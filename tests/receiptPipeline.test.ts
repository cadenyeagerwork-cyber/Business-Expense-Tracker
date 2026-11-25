import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "./helpers/db";
import { createUserWithBusiness } from "./helpers/factories";
import { renderTextAsPdfBuffer, renderTextAsPngBuffer, knoxDetailingReceiptLines } from "./helpers/fixtures";
import { ingestReceiptFile, retryImportItem } from "@/server/receiptPipeline";
import { prisma } from "@/lib/prisma";

beforeEach(async () => {
  await resetDb();
});

describe("receipt ingestion pipeline", () => {
  it("auto-posts a clean PDF receipt with all required fields present", async () => {
    const { business } = await createUserWithBusiness("u1@example.com", "Knox Prestige Detailing");
    const pdf = await renderTextAsPdfBuffer(knoxDetailingReceiptLines());

    const batch = await prisma.importBatch.create({ data: { businessId: business.id, source: "DIRECT_UPLOAD" } });
    const item = await ingestReceiptFile({
      businessId: business.id,
      source: "DIRECT_UPLOAD",
      buffer: pdf,
      originalFilename: "receipt.pdf",
      mimeType: "application/pdf",
      importBatchId: batch.id,
    });

    expect(item.status).toBe("ADDED");
    const expense = await prisma.expense.findUnique({ where: { id: item.expenseId! } });
    expect(expense?.status).toBe("POSTED");
    expect(expense?.merchant).toBe("HOME DEPOT");
    expect(expense?.amount?.toString()).toBe("37.49");
  });

  it("dedupes the same Drive file id across two import runs into one expense", async () => {
    const { business } = await createUserWithBusiness("u2@example.com", "Knox Prestige Detailing");
    const pdf = await renderTextAsPdfBuffer(knoxDetailingReceiptLines({ total: "55.00" }));
    const batch = await prisma.importBatch.create({ data: { businessId: business.id, source: "DRIVE_IMPORT" } });

    const first = await ingestReceiptFile({
      businessId: business.id,
      source: "DRIVE_IMPORT",
      buffer: pdf,
      originalFilename: "receipt.pdf",
      mimeType: "application/pdf",
      driveFileId: "drive-file-123",
      driveFileName: "receipt.pdf",
      importBatchId: batch.id,
    });
    const second = await ingestReceiptFile({
      businessId: business.id,
      source: "DRIVE_IMPORT",
      buffer: pdf,
      originalFilename: "receipt.pdf",
      mimeType: "application/pdf",
      driveFileId: "drive-file-123",
      driveFileName: "receipt.pdf",
      importBatchId: batch.id,
    });

    expect(first.id).toBe(second.id);
    expect(first.status).toBe("ADDED");
    const expenseCount = await prisma.expense.count({ where: { businessId: business.id } });
    expect(expenseCount).toBe(1);
  });

  it("detects the same file content uploaded directly after being imported from Drive, as one expense", async () => {
    const { business } = await createUserWithBusiness("u3@example.com", "Knox Prestige Detailing");
    const pdf = await renderTextAsPdfBuffer(knoxDetailingReceiptLines({ total: "61.23" }));
    const batch = await prisma.importBatch.create({ data: { businessId: business.id, source: "DRIVE_IMPORT" } });

    await ingestReceiptFile({
      businessId: business.id,
      source: "DRIVE_IMPORT",
      buffer: pdf,
      originalFilename: "receipt.pdf",
      mimeType: "application/pdf",
      driveFileId: "drive-file-999",
      driveFileName: "receipt.pdf",
      importBatchId: batch.id,
    });

    const uploadBatch = await prisma.importBatch.create({ data: { businessId: business.id, source: "DIRECT_UPLOAD" } });
    const uploadItem = await ingestReceiptFile({
      businessId: business.id,
      source: "DIRECT_UPLOAD",
      buffer: pdf, // identical bytes
      originalFilename: "receipt-copy.pdf",
      mimeType: "application/pdf",
      importBatchId: uploadBatch.id,
    });

    expect(uploadItem.status).toBe("SKIPPED_DUPLICATE");
    const expenseCount = await prisma.expense.count({ where: { businessId: business.id } });
    expect(expenseCount).toBe(1);
  });

  it("sends a blurry/garbled receipt to review instead of guessing missing fields", async () => {
    const { business } = await createUserWithBusiness("u4@example.com", "Knox Prestige Detailing");
    // No recognizable total/date — simulates an unreadable/blurry scan.
    const png = await renderTextAsPngBuffer(["asdkj alskdj", "zzqxw 99221", "nnnnnn"]);
    const batch = await prisma.importBatch.create({ data: { businessId: business.id, source: "DIRECT_UPLOAD" } });

    const item = await ingestReceiptFile({
      businessId: business.id,
      source: "DIRECT_UPLOAD",
      buffer: png,
      originalFilename: "blurry.png",
      mimeType: "image/png",
      importBatchId: batch.id,
    });

    expect(item.status).toBe("NEEDS_REVIEW");
    const expense = await prisma.expense.findUnique({ where: { id: item.expenseId! } });
    expect(expense?.status).toBe("PENDING_REVIEW");
  });

  it("sends a receipt billed to a different business to review", async () => {
    const { business } = await createUserWithBusiness("u5@example.com", "Knox Prestige Detailing");
    const pdf = await renderTextAsPdfBuffer([
      "OFFICE DEPOT",
      "Bill To: Acme Consulting LLC",
      "Date: 02/01/2026",
      "Total: $120.00",
    ]);
    const batch = await prisma.importBatch.create({ data: { businessId: business.id, source: "DIRECT_UPLOAD" } });

    const item = await ingestReceiptFile({
      businessId: business.id,
      source: "DIRECT_UPLOAD",
      buffer: pdf,
      originalFilename: "conflict.pdf",
      mimeType: "application/pdf",
      importBatchId: batch.id,
    });

    expect(item.status).toBe("NEEDS_REVIEW");
    expect(item.reviewReason).toBe("BUSINESS_NAME_CONFLICT");
  });

  it("routes non-USD receipts to review and never posts them", async () => {
    const { business } = await createUserWithBusiness("u6@example.com", "Knox Prestige Detailing");
    const pdf = await renderTextAsPdfBuffer(["LONDON SUPPLY CO", "Date: 01/10/2026", "Total: £45.00"]);
    const batch = await prisma.importBatch.create({ data: { businessId: business.id, source: "DIRECT_UPLOAD" } });

    const item = await ingestReceiptFile({
      businessId: business.id,
      source: "DIRECT_UPLOAD",
      buffer: pdf,
      originalFilename: "gbp.pdf",
      mimeType: "application/pdf",
      importBatchId: batch.id,
    });

    expect(item.status).toBe("NEEDS_REVIEW");
    expect(item.reviewReason).toBe("NON_USD_CURRENCY");
  });

  it("marks a hard processing failure as FAILED, keeps the stored bytes for retry, and only allows retrying failures", async () => {
    const { business } = await createUserWithBusiness("u7@example.com", "Knox Prestige Detailing");
    const batch = await prisma.importBatch.create({ data: { businessId: business.id, source: "DIRECT_UPLOAD" } });

    // An unsupported mimetype throws inside extractTextFromFile, exercising
    // the FAILED path without needing to fake a storage/OCR crash.
    const item = await ingestReceiptFile({
      businessId: business.id,
      source: "DIRECT_UPLOAD",
      buffer: Buffer.from("not a real file"),
      originalFilename: "bad.txt",
      mimeType: "text/plain",
      importBatchId: batch.id,
    });
    expect(item.status).toBe("FAILED");
    expect(item.failureReason).toMatch(/Unsupported receipt file type/);

    // The bytes were stored before extraction ran, so retrying re-reads
    // them from storage rather than requiring re-upload. Retrying the same
    // unsupported file naturally fails again (not an unexpected throw).
    const retried = await retryImportItem(item.id);
    expect(retried.status).toBe("FAILED");
    expect(retried.retryCount).toBe(2);

    // Only items that are actually FAILED can be retried.
    const batch2 = await prisma.importBatch.create({ data: { businessId: business.id, source: "DIRECT_UPLOAD" } });
    const good = await ingestReceiptFile({
      businessId: business.id,
      source: "DIRECT_UPLOAD",
      buffer: await renderTextAsPdfBuffer(knoxDetailingReceiptLines()),
      originalFilename: "good.pdf",
      mimeType: "application/pdf",
      importBatchId: batch2.id,
    });
    expect(good.status).toBe("ADDED");
    await expect(retryImportItem(good.id)).rejects.toThrow(/Only failed import items/);
  });
});
