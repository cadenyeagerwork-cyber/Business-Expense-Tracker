import type { BackupTrigger } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { sha256Hex } from "@/lib/crypto";
import { getStorageAdapter } from "@/lib/storage";
import { getDriveClientForBusiness } from "@/lib/drive/factory";
import { buildBusinessExport, buildLedgerCsv } from "@/server/exportFormat";

function snapshotFolderName(date: Date): string {
  return `backup-${date.toISOString().replace(/[:.]/g, "-")}`;
}

/**
 * Creates one dated, versioned recovery snapshot in the business's
 * configured Drive backup folder: a CSV ledger, a machine-readable JSON
 * export, and copies of every original receipt file. The completion
 * manifest is written LAST, and only after every file has been uploaded
 * AND re-downloaded to verify its checksum — so a snapshot folder missing
 * manifest.json is never mistaken for a valid, restorable backup. If
 * anything fails partway through, this snapshot is marked FAILED and any
 * previous COMPLETED snapshot (its own separate dated folder) is left
 * completely untouched.
 */
export async function runBackup(businessId: string, trigger: BackupTrigger, userId: string | null) {
  const mapping = await prisma.driveFolderMapping.findUnique({
    where: { businessId_kind: { businessId, kind: "BACKUP" } },
  });
  if (!mapping) throw new HttpError(400, "No Drive backup folder is configured for this business");

  const snapshot = await prisma.backupSnapshot.create({
    data: { businessId, trigger, createdByUserId: userId, status: "IN_PROGRESS" },
  });

  try {
    const client = await getDriveClientForBusiness(businessId);
    const now = new Date();
    const folderName = snapshotFolderName(now);
    const snapshotFolder = await client.createFolder(folderName, mapping.driveFolderId);

    const exportData = await buildBusinessExport(businessId);
    const ledgerCsv = buildLedgerCsv(exportData);
    const exportJson = JSON.stringify(exportData, null, 2);

    const uploadedFiles: Array<{
      kind: "CSV_LEDGER" | "JSON_EXPORT" | "RECEIPT" | "MANIFEST";
      filename: string;
      driveFileId: string;
      checksum: string;
      byteSize: number;
      receiptId?: string;
    }> = [];

    // Drive has no concept of a slash-delimited "path" within one file
    // name — a real subfolder is required for the "receipts/" grouping to
    // survive a Drive "download folder as ZIP". `manifestPath` is the
    // logical path recorded in the manifest (and expected inside the
    // downloaded ZIP); `parentFolderId`/`uploadName` control where it
    // actually lands in Drive.
    async function uploadAndVerify(
      kind: "CSV_LEDGER" | "JSON_EXPORT" | "RECEIPT" | "MANIFEST",
      manifestPath: string,
      buffer: Buffer,
      mimeType: string,
      parentFolderId: string,
      uploadName: string,
      receiptId?: string
    ) {
      const checksum = sha256Hex(buffer);
      const { id: driveFileId } = await client.uploadFile(parentFolderId, uploadName, buffer, mimeType);

      // Verify: re-download what we just uploaded and compare checksums
      // before trusting it's part of a restorable snapshot.
      const verify = await client.downloadFile(driveFileId);
      const verifyChecksum = sha256Hex(verify.buffer);
      if (verifyChecksum !== checksum) {
        throw new Error(`Checksum mismatch verifying upload of ${manifestPath}`);
      }

      uploadedFiles.push({ kind, filename: manifestPath, driveFileId, checksum, byteSize: buffer.byteLength, receiptId });
    }

    await uploadAndVerify(
      "CSV_LEDGER",
      "ledger.csv",
      Buffer.from(ledgerCsv, "utf8"),
      "text/csv",
      snapshotFolder.id,
      "ledger.csv"
    );
    await uploadAndVerify(
      "JSON_EXPORT",
      "export.json",
      Buffer.from(exportJson, "utf8"),
      "application/json",
      snapshotFolder.id,
      "export.json"
    );

    const storage = await getStorageAdapter();
    let receiptsFolderId: string | null = null;
    const skippedReceiptIds: string[] = [];
    for (const receiptMeta of exportData.receipts) {
      const receiptRow = await prisma.receipt.findUniqueOrThrow({ where: { id: receiptMeta.id } });

      // Reference-mode receipts have no stored copy — re-download straight
      // from Drive so the snapshot still contains a real,
      // independently-restorable file. But a receipt attached via an
      // unverified Drive link (no Drive connection involved at all, or a
      // file this business's connection genuinely can't reach) has no
      // bytes available anywhere. Skip just that one file rather than
      // failing the whole backup — its metadata (link, notes, amount,
      // category) still round-trips through export.json either way.
      let fileBuffer: Buffer | null = null;
      if (receiptRow.storageKey) {
        fileBuffer = await storage.getObject(receiptRow.storageKey);
      } else if (receiptRow.driveFileId) {
        try {
          const fetched = await client.downloadFile(receiptRow.driveFileId);
          fileBuffer = fetched.buffer;
        } catch {
          skippedReceiptIds.push(receiptRow.id);
          continue;
        }
      } else {
        skippedReceiptIds.push(receiptRow.id);
        continue;
      }

      if (!receiptsFolderId) {
        const receiptsFolder = await client.createFolder("receipts", snapshotFolder.id);
        receiptsFolderId = receiptsFolder.id;
      }
      await uploadAndVerify(
        "RECEIPT",
        `receipts/${receiptMeta.backupFilename}`,
        fileBuffer,
        receiptRow.mimeType,
        receiptsFolderId,
        receiptMeta.backupFilename,
        receiptRow.id
      );
    }

    const manifest = {
      formatVersion: 1,
      snapshotId: snapshot.id,
      businessId,
      businessName: exportData.business.name,
      createdAt: now.toISOString(),
      files: uploadedFiles.map((f) => ({
        kind: f.kind,
        filename: f.filename,
        driveFileId: f.driveFileId,
        checksum: f.checksum,
        byteSize: f.byteSize,
      })),
    };
    const manifestBuffer = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
    const manifestChecksum = sha256Hex(manifestBuffer);
    const { id: manifestDriveFileId } = await client.uploadFile(
      snapshotFolder.id,
      "manifest.json",
      manifestBuffer,
      "application/json"
    );

    await prisma.$transaction([
      prisma.backupFile.createMany({
        data: uploadedFiles.map((f) => ({
          snapshotId: snapshot.id,
          kind: f.kind,
          filename: f.filename,
          driveFileId: f.driveFileId,
          checksum: f.checksum,
          byteSize: f.byteSize,
          receiptId: f.receiptId,
        })),
      }),
      prisma.backupSnapshot.update({
        where: { id: snapshot.id },
        data: {
          status: "COMPLETED",
          driveFolderId: snapshotFolder.id,
          driveFolderName: folderName,
          manifestDriveFileId,
          manifestChecksum,
          completedAt: new Date(),
        },
      }),
      prisma.business.update({
        where: { id: businessId },
        data: { backupLastRunAt: new Date() },
      }),
    ]);

    const completed = await prisma.backupSnapshot.findUniqueOrThrow({
      where: { id: snapshot.id },
      include: { files: true },
    });
    return { ...completed, skippedReceiptCount: skippedReceiptIds.length };
  } catch (err) {
    await prisma.backupSnapshot.update({
      where: { id: snapshot.id },
      data: {
        status: "FAILED",
        errorMessage: err instanceof Error ? err.message : "Unknown backup error",
        completedAt: new Date(),
      },
    });
    throw err;
  }
}

export async function getBackupHistory(businessId: string) {
  const snapshots = await prisma.backupSnapshot.findMany({
    where: { businessId },
    orderBy: { startedAt: "desc" },
    take: 20,
  });
  const lastSuccessful = snapshots.find((s) => s.status === "COMPLETED") ?? null;
  const lastFailed = snapshots.find((s) => s.status === "FAILED") ?? null;
  return { snapshots, lastSuccessful, lastFailed };
}
