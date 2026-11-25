import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { getDriveClientForUser } from "@/lib/drive/factory";
import { ingestReceiptFile } from "@/server/receiptPipeline";
import { getImportBatchStatus } from "@/server/importBatchService";

const SUPPORTED_MIME = new Set(["application/pdf", "image/jpeg", "image/png"]);

/**
 * Scans a business's configured Drive inbox folder and imports every
 * supported file through the same pipeline direct uploads use. Files whose
 * Drive id was already imported before (and didn't fail) are left alone —
 * tallied as "alreadyImported" in the summary but never reprocessed, so
 * running this repeatedly on the same folder is always safe.
 */
export async function startDriveImport(businessId: string, triggeredByUserId: string) {
  const mapping = await prisma.driveFolderMapping.findUnique({
    where: { businessId_kind: { businessId, kind: "INBOX" } },
  });
  if (!mapping) throw new HttpError(400, "No Drive inbox folder is configured for this business");

  const batch = await prisma.importBatch.create({
    data: { businessId, source: "DRIVE_IMPORT", triggeredByUserId },
  });

  let alreadyImported = 0;
  let skippedUnsupported = 0;

  try {
    const client = await getDriveClientForUser(mapping.driveConnectionUserId);
    const files = await client.listFolderFiles(mapping.driveFolderId);

    for (const file of files) {
      if (!SUPPORTED_MIME.has(file.mimeType)) {
        skippedUnsupported += 1;
        continue;
      }

      const existing = await prisma.importItem.findUnique({
        where: { businessId_driveFileId: { businessId, driveFileId: file.id } },
      });
      if (existing && existing.status !== "FAILED") {
        alreadyImported += 1;
        continue;
      }

      const { buffer, mimeType } = await client.downloadFile(file.id);
      await ingestReceiptFile({
        businessId,
        source: "DRIVE_IMPORT",
        buffer,
        originalFilename: file.name,
        mimeType,
        driveFileId: file.id,
        driveFileName: file.name,
        importBatchId: batch.id,
      });
    }

    await prisma.importBatch.update({
      where: { id: batch.id },
      data: { status: "COMPLETED", finishedAt: new Date() },
    });
  } catch (err) {
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        status: "FAILED",
        finishedAt: new Date(),
        errorMessage: err instanceof Error ? err.message : "Unknown Drive import error",
      },
    });
    throw err;
  }

  const status = await getImportBatchStatus(businessId, batch.id);
  return { ...status, alreadyImported, skippedUnsupported };
}
