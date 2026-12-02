import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { sha256Hex } from "@/lib/crypto";
import { extractDriveFileId } from "@/lib/drive/driveLinks";
import { getAnyDriveConnectionUserId } from "@/server/driveFolderService";
import { getDriveClientForUser } from "@/lib/drive/factory";
import { getStorageAdapter } from "@/lib/storage";
import { isDriveReferenceMode } from "@/lib/driveReceiptMode";

/**
 * Attaches a receipt identified by a pasted Google Drive link (or bare
 * file id) to an expense — the write-side counterpart to the Drive inbox
 * import pipeline, used when an MCP client (an AI that already read the
 * receipt itself) hands over a link instead of raw file bytes.
 *
 * The file is always fetched once to verify it's real and accessible, and
 * to compute its content hash for the same cross-method dedup the upload
 * and Drive-import paths use. Whether a permanent copy is also written to
 * object storage follows the same DRIVE_RECEIPT_MODE setting as Drive
 * inbox imports.
 */
export async function attachDriveReceiptLink(
  businessId: string,
  expenseId: string,
  driveLinkOrId: string
) {
  const expense = await prisma.expense.findFirst({ where: { id: expenseId, businessId } });
  if (!expense) throw new HttpError(404, "Expense not found");

  const fileId = extractDriveFileId(driveLinkOrId);
  if (!fileId) throw new HttpError(400, "Could not parse a Drive file id from that link");

  // Already linked to this business? Reuse it rather than re-downloading
  // and creating a duplicate Receipt row.
  const existingByDriveId = await prisma.receipt.findFirst({ where: { businessId, driveFileId: fileId } });
  if (existingByDriveId) {
    return prisma.receipt.update({ where: { id: existingByDriveId.id }, data: { expenseId } });
  }

  const connectionUserId = await getAnyDriveConnectionUserId(businessId);
  const client = await getDriveClientForUser(connectionUserId);

  let fetched;
  try {
    fetched = await client.downloadFile(fileId);
  } catch (err) {
    throw new HttpError(
      400,
      `Could not read that Drive file with this business's connected account: ${err instanceof Error ? err.message : "unknown error"}`
    );
  }

  const contentHash = sha256Hex(fetched.buffer);

  // Cross-method dedup: the same bytes might already exist as a direct
  // upload or a different Drive-imported copy.
  const existingByHash = await prisma.receipt.findFirst({ where: { businessId, contentHash } });
  if (existingByHash) {
    return prisma.receipt.update({ where: { id: existingByHash.id }, data: { expenseId } });
  }

  let storageKey: string | null = null;
  if (!isDriveReferenceMode()) {
    const storage = await getStorageAdapter();
    storageKey = `${businessId}/receipts/${fileId}`;
    await storage.putObject(storageKey, fetched.buffer, fetched.mimeType ?? "application/octet-stream");
  }

  return prisma.receipt.create({
    data: {
      businessId,
      storageKey,
      originalFilename: fetched.name,
      mimeType: fetched.mimeType || "application/octet-stream",
      fileSizeBytes: fetched.buffer.byteLength,
      contentHash,
      source: "DRIVE_IMPORT",
      driveFileId: fileId,
      expenseId,
    },
  });
}
