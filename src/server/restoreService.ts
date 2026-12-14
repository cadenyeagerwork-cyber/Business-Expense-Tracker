import { randomUUID } from "crypto";
import JSZip from "jszip";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { sha256Hex } from "@/lib/crypto";
import { getStorageAdapter } from "@/lib/storage";
import { EXPORT_FORMAT_VERSION, type BusinessExportV1 } from "@/server/exportFormat";

const manifestSchema = z.object({
  formatVersion: z.number(),
  snapshotId: z.string(),
  businessId: z.string(),
  businessName: z.string(),
  createdAt: z.string(),
  files: z.array(
    z.object({
      kind: z.enum(["CSV_LEDGER", "JSON_EXPORT", "RECEIPT", "MANIFEST"]),
      filename: z.string(),
      driveFileId: z.string(),
      checksum: z.string(),
      byteSize: z.number(),
    })
  ),
});

const TEMP_PREFIX = "restore-temp";

function tempZipKey(restoreJobId: string): string {
  return `${TEMP_PREFIX}/${restoreJobId}.zip`;
}

export interface RestorePreview {
  restoreJobId: string;
  businessName: string;
  snapshotCreatedAt: string;
  expenseCount: number;
  postedCount: number;
  pendingReviewCount: number;
  receiptCount: number;
  categoryCount: number;
}

/**
 * Validates an uploaded snapshot ZIP (as downloaded from the business's
 * Drive backup folder) against its manifest — every manifest-listed file
 * must be present in the ZIP with a matching checksum — and stashes the
 * ZIP bytes so a subsequent confirm can perform the actual restore. Nothing
 * is written to the main database yet; this step is read-only preview.
 */
export async function previewRestoreFromZip(buffer: Buffer, userId: string): Promise<RestorePreview> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new HttpError(400, "That file is not a valid ZIP archive");
  }

  const manifestEntry = zip.file("manifest.json");
  if (!manifestEntry) throw new HttpError(400, "manifest.json not found in archive — is this a backup snapshot?");

  let manifest;
  try {
    manifest = manifestSchema.parse(JSON.parse(await manifestEntry.async("string")));
  } catch (err) {
    throw new HttpError(400, `Invalid manifest.json: ${err instanceof Error ? err.message : "parse error"}`);
  }

  if (manifest.formatVersion > EXPORT_FORMAT_VERSION) {
    throw new HttpError(400, `Snapshot format version ${manifest.formatVersion} is newer than this app supports`);
  }

  const problems: string[] = [];
  for (const fileEntry of manifest.files) {
    const zipEntry = zip.file(fileEntry.filename);
    if (!zipEntry) {
      problems.push(`Missing file listed in manifest: ${fileEntry.filename}`);
      continue;
    }
    const bytes = await zipEntry.async("nodebuffer");
    const checksum = sha256Hex(bytes);
    if (checksum !== fileEntry.checksum) {
      problems.push(`Checksum mismatch for ${fileEntry.filename} — the file may be corrupted or altered`);
    }
    if (bytes.byteLength !== fileEntry.byteSize) {
      problems.push(`Size mismatch for ${fileEntry.filename}`);
    }
  }
  if (problems.length > 0) {
    throw new HttpError(400, `Snapshot validation failed: ${problems.join("; ")}`);
  }

  const exportEntry = zip.file("export.json");
  if (!exportEntry) throw new HttpError(400, "export.json not found in archive");
  const exportData: BusinessExportV1 = JSON.parse(await exportEntry.async("string"));

  const restoreJob = await prisma.restoreJob.create({
    data: {
      status: "PENDING",
      sourceDescription: `${manifest.businessName} snapshot from ${manifest.createdAt}`,
      createdByUserId: userId,
      manifestJson: JSON.stringify(manifest),
    },
  });

  const storage = await getStorageAdapter();
  await storage.putObject(tempZipKey(restoreJob.id), buffer, "application/zip");

  return {
    restoreJobId: restoreJob.id,
    businessName: exportData.business.name,
    snapshotCreatedAt: exportData.exportedAt,
    expenseCount: exportData.expenses.length,
    postedCount: exportData.expenses.filter((e) => e.status === "POSTED").length,
    pendingReviewCount: exportData.expenses.filter((e) => e.status === "PENDING_REVIEW").length,
    receiptCount: exportData.receipts.length,
    categoryCount: exportData.categories.length,
  };
}

/**
 * Performs the actual restore into a brand-new business workspace. Runs as
 * one all-or-nothing database transaction: if anything fails, nothing is
 * persisted (no half-restored business can ever appear in anyone's
 * workspace list), and the job is marked FAILED so the user can retry —
 * a retry simply re-runs this from the same stashed ZIP with a fresh
 * business id.
 */
export async function confirmRestore(restoreJobId: string, userId: string) {
  const job = await prisma.restoreJob.findUnique({ where: { id: restoreJobId } });
  if (!job || job.createdByUserId !== userId) throw new HttpError(404, "Restore job not found");
  if (job.status === "COMPLETED") throw new HttpError(409, "This restore has already completed");

  await prisma.restoreJob.update({ where: { id: job.id }, data: { status: "RESTORING", errorMessage: null } });

  const storage = await getStorageAdapter();
  let zipBuffer: Buffer;
  try {
    zipBuffer = await storage.getObject(tempZipKey(job.id));
  } catch {
    await prisma.restoreJob.update({
      where: { id: job.id },
      data: { status: "FAILED", errorMessage: "The uploaded snapshot has expired; please upload it again" },
    });
    throw new HttpError(410, "The uploaded snapshot has expired; please upload it again");
  }

  try {
    const zip = await JSZip.loadAsync(zipBuffer);
    const exportEntry = zip.file("export.json");
    if (!exportEntry) throw new Error("export.json missing from stashed snapshot");
    const exportData: BusinessExportV1 = JSON.parse(await exportEntry.async("string"));

    const newBusinessId = randomUUID();

    // The source business this snapshot came from may still exist in this
    // very database (restoring is a recovery *test*, not just a disaster
    // scenario) — so original row ids can't be reused as-is, or inserting
    // them under the new business would collide with the still-existing
    // originals on their shared primary key. Every restored row gets a
    // fresh id, with cross-references remapped through these tables.
    const categoryIdMap = new Map(exportData.categories.map((c) => [c.id, randomUUID()]));
    const expenseIdMap = new Map(exportData.expenses.map((e) => [e.id, randomUUID()]));
    const receiptIdMap = new Map(exportData.receipts.map((r) => [r.id, randomUUID()]));

    // Receipt file bytes are written to object storage outside the DB
    // transaction (storage isn't transactional). If the DB transaction
    // below fails, these become harmless orphans under a business id that
    // was never committed — a maintenance sweep can reclaim them later.
    //
    // A receipt with no corresponding zip entry is expected, not
    // corruption: it was an unverified-Drive-link receipt (or otherwise
    // unfetchable at backup time) that the backup deliberately skipped
    // including as a file. The manifest checksum validation in
    // previewRestoreFromZip already rejects the restore if a file the
    // manifest actually CLAIMS to include is missing or altered, so by
    // this point a missing entry here only ever means "never backed up as
    // a file" — restore it as a metadata-only receipt (no storageKey).
    const receiptStorageKeys = new Map<string, string>();
    for (const r of exportData.receipts) {
      const entry = zip.file(`receipts/${r.backupFilename}`);
      if (!entry) continue;
      const bytes = await entry.async("nodebuffer");
      const ext = r.originalFilename.includes(".") ? r.originalFilename.slice(r.originalFilename.lastIndexOf(".")) : "";
      const newReceiptId = receiptIdMap.get(r.id)!;
      const key = `${newBusinessId}/receipts/${newReceiptId}${ext}`;
      await storage.putObject(key, bytes, r.mimeType);
      receiptStorageKeys.set(r.id, key);
    }

    await prisma.$transaction(
      async (tx) => {
        await tx.business.create({
          data: {
            id: newBusinessId,
            name: `${exportData.business.name} (Restored)`,
            status: "RESTORING",
            defaultCurrency: exportData.business.defaultCurrency,
            restoredFromRestoreJobId: job.id,
            memberships: { create: { userId, role: "OWNER" } },
          },
        });

        if (exportData.categories.length > 0) {
          await tx.category.createMany({
            data: exportData.categories.map((c) => ({
              id: categoryIdMap.get(c.id)!,
              businessId: newBusinessId,
              key: c.key,
              name: c.name,
              isSystem: c.isSystem,
              cpaAttentionFlag: c.cpaAttentionFlag,
              sortOrder: c.sortOrder,
            })),
          });
        }

        if (exportData.expenses.length > 0) {
          await tx.expense.createMany({
            data: exportData.expenses.map((e) => ({
              id: expenseIdMap.get(e.id)!,
              businessId: newBusinessId,
              merchant: e.merchant,
              transactionDate: e.transactionDate ? new Date(e.transactionDate) : null,
              amount: e.amount,
              currency: e.currency,
              categoryId: e.categoryId ? categoryIdMap.get(e.categoryId) ?? null : null,
              notes: e.notes,
              status: e.status as "POSTED" | "PENDING_REVIEW",
              reviewReason: e.reviewReason as never,
              createdAt: new Date(e.createdAt),
            })),
          });
        }

        if (exportData.receipts.length > 0) {
          await tx.receipt.createMany({
            data: exportData.receipts.map((r) => ({
              id: receiptIdMap.get(r.id)!,
              businessId: newBusinessId,
              storageKey: receiptStorageKeys.get(r.id) ?? null,
              originalFilename: r.originalFilename,
              mimeType: r.mimeType,
              fileSizeBytes: r.fileSizeBytes,
              contentHash: r.contentHash,
              source: r.source as "DIRECT_UPLOAD" | "DRIVE_IMPORT",
              driveFileId: r.driveFileId,
              expenseId: r.expenseId ? expenseIdMap.get(r.expenseId) ?? null : null,
              extractedMerchant: r.extractedMerchant,
              extractedDate: r.extractedDate ? new Date(r.extractedDate) : null,
              extractedAmount: r.extractedAmount,
              extractedCurrency: r.extractedCurrency,
              extractedBilledTo: r.extractedBilledTo,
            })),
          });
        }

        if (exportData.merchantCategoryRules.length > 0) {
          await tx.merchantCategoryRule.createMany({
            data: exportData.merchantCategoryRules
              .filter((r) => categoryIdMap.has(r.categoryId))
              .map((r) => ({
                businessId: newBusinessId,
                merchantNormalized: r.merchantNormalized,
                categoryId: categoryIdMap.get(r.categoryId)!,
                confirmedCount: r.confirmedCount,
              })),
          });
        }

        if (exportData.importItems.length > 0) {
          const restoredBatch = await tx.importBatch.create({
            data: {
              businessId: newBusinessId,
              source: "DIRECT_UPLOAD",
              status: "COMPLETED",
              finishedAt: new Date(),
            },
          });
          await tx.importItem.createMany({
            data: exportData.importItems.map((i) => ({
              importBatchId: restoredBatch.id,
              businessId: newBusinessId,
              source: i.source as "DIRECT_UPLOAD" | "DRIVE_IMPORT",
              driveFileId: i.driveFileId,
              driveFileName: i.driveFileName,
              originalFilename: i.originalFilename,
              contentHash: i.contentHash,
              receiptId: i.receiptId ? receiptIdMap.get(i.receiptId) ?? null : null,
              expenseId: i.expenseId ? expenseIdMap.get(i.expenseId) ?? null : null,
              status: i.status as never,
              reviewReason: i.reviewReason as never,
              failureReason: i.failureReason,
            })),
          });
        }

        await tx.business.update({ where: { id: newBusinessId }, data: { status: "ACTIVE" } });
      },
      { timeout: 30000 }
    );

    await storage.deleteObject(tempZipKey(job.id)).catch(() => undefined);

    return prisma.restoreJob.update({
      where: { id: job.id },
      data: { status: "COMPLETED", targetBusinessId: newBusinessId, completedAt: new Date() },
    });
  } catch (err) {
    await prisma.restoreJob.update({
      where: { id: job.id },
      data: { status: "FAILED", errorMessage: err instanceof Error ? err.message : "Unknown restore error" },
    });
    throw err;
  }
}
