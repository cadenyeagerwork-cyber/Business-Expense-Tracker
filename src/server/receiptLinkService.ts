import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { sha256Hex } from "@/lib/crypto";
import { validateDriveLink } from "@/lib/drive/driveLinks";
import { getDriveClientForBusiness } from "@/lib/drive/factory";
import { getStorageAdapter } from "@/lib/storage";
import { isDriveReferenceMode } from "@/lib/driveReceiptMode";
import { extensionForMimeType } from "@/lib/mimeExtensions";

/**
 * Attaches a receipt identified by a pasted Google Drive link (or bare
 * file id) to an expense — the write-side counterpart to the Drive inbox
 * import pipeline, used when an MCP client (an AI that already read the
 * receipt itself) hands over a link instead of raw file bytes.
 *
 * Takes one of two paths depending on whether this business has completed
 * its own Drive OAuth connection:
 *
 *  - Connected: fetches the file once via that connection to confirm it's
 *    real and accessible, compute a real content hash for cross-method
 *    dedup, and (depending on DRIVE_RECEIPT_MODE) store a permanent copy.
 *    If the fetch fails — e.g. the file isn't inside a Picker-granted
 *    folder — that's surfaced as a real error, not silently downgraded,
 *    since the fix (move the file into the granted folder, or finish
 *    connecting Drive) is something the caller should actually act on.
 *
 *  - Not connected: falls back to a lightweight unverified path that never
 *    makes a Drive API call at all — just validates the link's shape
 *    (host + file id) and stores it as-is. This is what lets receipt
 *    links get attached for a business that hasn't finished Drive setup,
 *    at the cost of not being able to confirm the file is real or dedupe
 *    it by content. Rendering later uses Drive's /preview embed, which
 *    runs on the VIEWER's own Google session — the app needs no Drive
 *    access at all for that to work.
 */
export async function attachDriveReceiptLink(businessId: string, expenseId: string, driveLinkOrId: string) {
  const connection = await prisma.driveConnection.findUnique({ where: { businessId } });
  return connection
    ? attachVerified(businessId, expenseId, driveLinkOrId)
    : attachUnverified(businessId, expenseId, driveLinkOrId);
}

async function attachVerified(businessId: string, expenseId: string, driveLinkOrId: string) {
  const expense = await prisma.expense.findFirst({ where: { id: expenseId, businessId } });
  if (!expense) throw new HttpError(404, "Expense not found");

  const parsed = validateDriveLink(driveLinkOrId);
  if (!parsed.ok) {
    throw new HttpError(
      400,
      parsed.reason === "invalid_host"
        ? "That link isn't a drive.google.com or docs.google.com URL"
        : "Could not find a Drive file id in that link"
    );
  }
  const fileId = parsed.fileId;

  // Already linked to this business? Reuse it rather than re-downloading
  // and creating a duplicate Receipt row.
  const existingByDriveId = await prisma.receipt.findFirst({ where: { businessId, driveFileId: fileId } });
  if (existingByDriveId) {
    return prisma.receipt.update({ where: { id: existingByDriveId.id }, data: { expenseId } });
  }

  const client = await getDriveClientForBusiness(businessId);

  let fetched;
  try {
    fetched = await client.downloadFile(fileId);
  } catch (err) {
    throw new HttpError(
      400,
      `Could not read that Drive file with this business's connected account: ${err instanceof Error ? err.message : "unknown error"}. ` +
        "If the file is real and you own it, it most likely isn't inside a folder this app's Drive connection was granted access to via the picker — drive.file scope only covers files it created or that were explicitly picked, not arbitrary files by id."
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
    const ext = extensionForMimeType(fetched.mimeType ?? "");
    storageKey = `${businessId}/receipts/${fileId}${ext}`;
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

/** No Drive connection for this business: validate the link's shape only
 * (host + file id, pure string parsing, no network call) and store it
 * as-is. Nothing here confirms the file is real, reads its contents, or
 * can dedupe by actual bytes — only by the file id/link itself. */
async function attachUnverified(businessId: string, expenseId: string, driveLinkOrId: string) {
  const expense = await prisma.expense.findFirst({ where: { id: expenseId, businessId } });
  if (!expense) throw new HttpError(404, "Expense not found");

  const parsed = validateDriveLink(driveLinkOrId);
  if (!parsed.ok) {
    throw new HttpError(
      400,
      parsed.reason === "invalid_host"
        ? "That link isn't a drive.google.com or docs.google.com URL"
        : "Could not find a Drive file id in that link"
    );
  }
  const fileId = parsed.fileId;

  const existing = await prisma.receipt.findFirst({ where: { businessId, driveFileId: fileId } });
  if (existing) {
    return prisma.receipt.update({ where: { id: existing.id }, data: { expenseId } });
  }

  // No real content hash is possible without fetching the file — hash the
  // file id itself purely so the NOT NULL column has a stable, meaningful
  // value; the driveFileId equality check above is the real dedup here.
  const referenceHash = sha256Hex(`unverified:${fileId}`);

  return prisma.receipt.create({
    data: {
      businessId,
      storageKey: null,
      originalFilename: `Drive file (unverified link, ${fileId})`,
      mimeType: "application/octet-stream",
      fileSizeBytes: 0,
      contentHash: referenceHash,
      source: "DRIVE_IMPORT",
      driveFileId: fileId,
      expenseId,
    },
  });
}
