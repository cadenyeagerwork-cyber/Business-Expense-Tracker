import { randomUUID } from "crypto";
import path from "path";
import type { ImportItem, ReceiptSource } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/crypto";
import { getStorageAdapter } from "@/lib/storage";
import { extractTextFromFile } from "@/server/textExtraction";
import { parseReceiptFields, billedToConflicts } from "@/server/receiptParsing";
import { isReportableCurrency, normalizeCurrencyCode } from "@/lib/money";
import { suggestCategoryForMerchant, recordMerchantCategoryConfirmation } from "@/server/expenseService";
import { UNCATEGORIZED_KEY } from "@/lib/categories";
import { isDriveReferenceMode } from "@/lib/driveReceiptMode";

export interface IngestFileInput {
  businessId: string;
  source: ReceiptSource;
  buffer: Buffer;
  originalFilename: string;
  mimeType: string;
  driveFileId?: string | null;
  driveFileName?: string | null;
  uploadedByUserId?: string | null;
  importBatchId: string;
}

function extensionFor(mimeType: string, filename: string): string {
  const fromName = path.extname(filename);
  if (fromName) return fromName;
  if (mimeType === "application/pdf") return ".pdf";
  if (mimeType === "image/png") return ".png";
  if (mimeType === "image/jpeg") return ".jpg";
  return "";
}

/**
 * Entry point used by BOTH the direct-upload route and the Drive import
 * route, so extraction, dedup, and auto-post rules never diverge between
 * the two ingestion methods.
 *
 * Returns the resulting ImportItem. For a Drive file that was already
 * imported before (same businessId + driveFileId), this is idempotent: it
 * returns the existing item without reprocessing, which is what makes
 * "import the same Drive file twice" safe to retry.
 */
export async function ingestReceiptFile(input: IngestFileInput): Promise<ImportItem> {
  if (input.source === "DRIVE_IMPORT" && input.driveFileId) {
    const existing = await prisma.importItem.findUnique({
      where: { businessId_driveFileId: { businessId: input.businessId, driveFileId: input.driveFileId } },
    });
    if (existing) {
      // Already seen this Drive file in this business before. Anything other
      // than a prior hard failure is considered handled — re-importing the
      // same folder must not create a second expense.
      if (existing.status !== "FAILED") return existing;
      // A previous attempt failed; since we were handed a fresh buffer,
      // retry it now rather than leaving it stuck until a manual retry.
      return processImportItem(existing.id, input.buffer, input.mimeType, input.uploadedByUserId ?? null);
    }
  }

  const importItem = await prisma.importItem.create({
    data: {
      importBatchId: input.importBatchId,
      businessId: input.businessId,
      source: input.source,
      driveFileId: input.driveFileId ?? null,
      driveFileName: input.driveFileName ?? null,
      originalFilename: input.originalFilename,
      status: "PENDING",
    },
  });

  return processImportItem(importItem.id, input.buffer, input.mimeType, input.uploadedByUserId ?? null);
}

/**
 * Re-runs the pipeline for an existing ImportItem (used for explicit
 * "retry failed" actions, and internally after ingestReceiptFile creates
 * the row). Safe to call multiple times: dedup checks run every time.
 */
export async function processImportItem(
  importItemId: string,
  buffer: Buffer,
  mimeType: string,
  uploadedByUserId: string | null
): Promise<ImportItem> {
  const importItem = await prisma.importItem.findUniqueOrThrow({ where: { id: importItemId } });
  const business = await prisma.business.findUniqueOrThrow({ where: { id: importItem.businessId } });

  const contentHash = sha256Hex(buffer);

  try {
    // On a retry, this item may already own a receipt from a previous
    // (failed) attempt — reuse it rather than re-running the duplicate
    // check, which would otherwise match the item's own stored file.
    let receipt = importItem.receiptId
      ? await prisma.receipt.findUnique({ where: { id: importItem.receiptId } })
      : null;

    if (!receipt) {
      // Cross-method duplicate detection: identical bytes already ingested
      // by a DIFFERENT prior item, whether by direct upload or Drive import.
      const existingReceipt = await prisma.receipt.findFirst({
        where: { businessId: importItem.businessId, contentHash },
      });

      if (existingReceipt) {
        return prisma.importItem.update({
          where: { id: importItem.id },
          data: {
            contentHash,
            receiptId: existingReceipt.id,
            expenseId: existingReceipt.expenseId,
            status: "SKIPPED_DUPLICATE",
            failureReason: null,
          },
        });
      }

      const receiptId = randomUUID();
      // Direct uploads always get a stored copy (there's no Drive file to
      // fall back to). Drive-sourced files only get one when reference
      // mode is off — see src/lib/driveReceiptMode.ts.
      const needsStorageCopy = importItem.source === "DIRECT_UPLOAD" || !isDriveReferenceMode();
      let storageKey: string | null = null;
      if (needsStorageCopy) {
        const storage = await getStorageAdapter();
        const ext = extensionFor(mimeType, importItem.originalFilename ?? importItem.driveFileName ?? "");
        storageKey = `${importItem.businessId}/receipts/${receiptId}${ext}`;
        await storage.putObject(storageKey, buffer, mimeType);
      }

      receipt = await prisma.receipt.create({
        data: {
          id: receiptId,
          businessId: importItem.businessId,
          storageKey,
          originalFilename: importItem.originalFilename ?? importItem.driveFileName ?? "receipt",
          mimeType,
          fileSizeBytes: buffer.byteLength,
          contentHash,
          source: importItem.source,
          driveFileId: importItem.driveFileId,
          uploadedByUserId,
        },
      });

      // Link the stored file to this import item immediately, before
      // extraction runs — if extraction throws, retry can still find the
      // already-stored bytes via this receipt rather than requiring re-upload.
      await prisma.importItem.update({ where: { id: importItem.id }, data: { receiptId: receipt.id, contentHash } });
    }

    const extraction = await extractTextFromFile(buffer, mimeType);
    const fields = parseReceiptFields(extraction.text);
    const conflict = billedToConflicts(fields.billedTo, business.name);

    await prisma.receipt.update({
      where: { id: receipt.id },
      data: {
        extractedMerchant: fields.merchant,
        extractedDate: fields.date ? new Date(fields.date) : null,
        extractedAmount: fields.amount,
        extractedCurrency: fields.currency,
        extractedBilledTo: fields.billedTo,
        extractedText: extraction.text.slice(0, 10000),
        extractionEngine: extraction.engine,
      },
    });

    const decision = await decideStatus({
      businessId: importItem.businessId,
      fields,
      conflict,
      contentHash,
    });

    let categoryId: string | undefined;
    if (fields.merchant) {
      const suggested = await suggestCategoryForMerchant(importItem.businessId, fields.merchant);
      categoryId = suggested?.id;
    }
    if (!categoryId) {
      const uncategorized = await prisma.category.findUnique({
        where: { businessId_key: { businessId: importItem.businessId, key: UNCATEGORIZED_KEY } },
      });
      categoryId = uncategorized?.id;
    }

    const expense = await prisma.expense.create({
      data: {
        businessId: importItem.businessId,
        merchant: fields.merchant,
        transactionDate: fields.date ? new Date(fields.date) : null,
        amount: fields.amount,
        currency: normalizeCurrencyCode(fields.currency) ?? fields.currency ?? "USD",
        categoryId,
        status: decision.status,
        reviewReason: decision.reviewReason,
      },
    });

    await prisma.receipt.update({ where: { id: receipt.id }, data: { expenseId: expense.id } });

    if (decision.status === "POSTED" && fields.merchant && categoryId) {
      await recordMerchantCategoryConfirmation(importItem.businessId, fields.merchant, categoryId);
    }

    return prisma.importItem.update({
      where: { id: importItem.id },
      data: {
        contentHash,
        receiptId: receipt.id,
        expenseId: expense.id,
        status: decision.status === "POSTED" ? "ADDED" : "NEEDS_REVIEW",
        reviewReason: decision.reviewReason,
        failureReason: null,
      },
    });
  } catch (err) {
    return prisma.importItem.update({
      where: { id: importItem.id },
      data: {
        contentHash,
        status: "FAILED",
        failureReason: err instanceof Error ? err.message : "Unknown processing error",
        retryCount: { increment: 1 },
      },
    });
  }
}

async function decideStatus(params: {
  businessId: string;
  fields: ReturnType<typeof parseReceiptFields>;
  conflict: boolean;
  contentHash: string;
}): Promise<{ status: "POSTED" | "PENDING_REVIEW"; reviewReason: ImportItem["reviewReason"] }> {
  const { fields, conflict } = params;

  if (!fields.merchant) return { status: "PENDING_REVIEW", reviewReason: "MISSING_MERCHANT" };
  if (!fields.date) return { status: "PENDING_REVIEW", reviewReason: "MISSING_DATE" };
  if (!fields.amount) return { status: "PENDING_REVIEW", reviewReason: "MISSING_AMOUNT" };
  if (!fields.currency) return { status: "PENDING_REVIEW", reviewReason: "MISSING_CURRENCY" };
  if (!isReportableCurrency(fields.currency)) {
    return { status: "PENDING_REVIEW", reviewReason: "NON_USD_CURRENCY" };
  }
  if (conflict) return { status: "PENDING_REVIEW", reviewReason: "BUSINESS_NAME_CONFLICT" };

  const likelyDuplicate = await prisma.expense.findFirst({
    where: {
      businessId: params.businessId,
      status: "POSTED",
      merchant: { equals: fields.merchant, mode: "insensitive" },
      transactionDate: new Date(fields.date),
      amount: fields.amount,
      currency: "USD",
    },
    include: { receipts: true },
  });
  if (likelyDuplicate && !likelyDuplicate.receipts.some((r) => r.contentHash === params.contentHash)) {
    return { status: "PENDING_REVIEW", reviewReason: "LIKELY_DUPLICATE" };
  }

  return { status: "POSTED", reviewReason: null };
}

export async function retryImportItem(importItemId: string): Promise<ImportItem> {
  const importItem = await prisma.importItem.findUniqueOrThrow({
    where: { id: importItemId },
    include: { receipt: true },
  });

  if (importItem.status !== "FAILED") {
    throw new Error("Only failed import items can be retried");
  }

  let buffer: Buffer;
  let mimeType: string;

  if (importItem.receipt?.storageKey) {
    // We already stored the bytes before the failure occurred — reuse them.
    const storage = await getStorageAdapter();
    buffer = await storage.getObject(importItem.receipt.storageKey);
    mimeType = importItem.receipt.mimeType;
  } else if (importItem.source === "DRIVE_IMPORT" && importItem.driveFileId) {
    // Either no stored copy yet, or this is a reference-mode receipt with
    // no copy at all — either way, re-fetch straight from Drive.
    const { fetchDriveFileContent } = await import("@/server/driveClient");
    const fetched = await fetchDriveFileContent(importItem.businessId, importItem.driveFileId);
    buffer = fetched.buffer;
    mimeType = fetched.mimeType;
  } else {
    throw new Error("Cannot retry: original file bytes are unavailable; please re-upload");
  }

  return processImportItem(importItem.id, buffer, mimeType, null);
}
