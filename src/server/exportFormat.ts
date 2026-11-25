import { stringify } from "csv-stringify/sync";
import { prisma } from "@/lib/prisma";

export const EXPORT_FORMAT_VERSION = 1;

/**
 * Versioned, machine-readable business export. Used for both Drive backup
 * snapshots and the input to restore. Deliberately excludes anything from
 * DriveConnection (OAuth tokens) — only business/expense/receipt/category
 * data that belongs to the business itself.
 */
export interface BusinessExportV1 {
  formatVersion: 1;
  exportedAt: string;
  business: {
    id: string;
    name: string;
    defaultCurrency: string;
    createdAt: string;
  };
  categories: Array<{
    id: string;
    key: string;
    name: string;
    isSystem: boolean;
    cpaAttentionFlag: boolean;
    sortOrder: number;
  }>;
  merchantCategoryRules: Array<{
    merchantNormalized: string;
    categoryId: string;
    confirmedCount: number;
  }>;
  expenses: Array<{
    id: string;
    merchant: string | null;
    transactionDate: string | null;
    amount: string | null;
    currency: string;
    categoryId: string | null;
    notes: string | null;
    status: string;
    reviewReason: string | null;
    createdAt: string;
    receiptIds: string[];
  }>;
  receipts: Array<{
    id: string;
    backupFilename: string;
    originalFilename: string;
    mimeType: string;
    fileSizeBytes: number;
    contentHash: string;
    source: string;
    driveFileId: string | null;
    expenseId: string | null;
    extractedMerchant: string | null;
    extractedDate: string | null;
    extractedAmount: string | null;
    extractedCurrency: string | null;
    extractedBilledTo: string | null;
  }>;
  /** Preserves Drive-file-id / content-hash dedup state so a restored
   * business doesn't re-import files it already has. */
  importItems: Array<{
    source: string;
    driveFileId: string | null;
    contentHash: string | null;
    status: string;
    reviewReason: string | null;
    failureReason: string | null;
    originalFilename: string | null;
    driveFileName: string | null;
    receiptId: string | null;
    expenseId: string | null;
  }>;
}

function receiptBackupFilename(receiptId: string, originalFilename: string): string {
  const safeName = originalFilename.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${receiptId}__${safeName}`;
}

export async function buildBusinessExport(businessId: string): Promise<BusinessExportV1> {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId } });
  const categories = await prisma.category.findMany({ where: { businessId } });
  const merchantCategoryRules = await prisma.merchantCategoryRule.findMany({ where: { businessId } });
  const expenses = await prisma.expense.findMany({ where: { businessId }, include: { receipts: true } });
  const receipts = await prisma.receipt.findMany({ where: { businessId } });
  const importItems = await prisma.importItem.findMany({ where: { businessId } });

  return {
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    business: {
      id: business.id,
      name: business.name,
      defaultCurrency: business.defaultCurrency,
      createdAt: business.createdAt.toISOString(),
    },
    categories: categories.map((c) => ({
      id: c.id,
      key: c.key,
      name: c.name,
      isSystem: c.isSystem,
      cpaAttentionFlag: c.cpaAttentionFlag,
      sortOrder: c.sortOrder,
    })),
    merchantCategoryRules: merchantCategoryRules.map((r) => ({
      merchantNormalized: r.merchantNormalized,
      categoryId: r.categoryId,
      confirmedCount: r.confirmedCount,
    })),
    expenses: expenses.map((e) => ({
      id: e.id,
      merchant: e.merchant,
      transactionDate: e.transactionDate ? e.transactionDate.toISOString().slice(0, 10) : null,
      amount: e.amount ? e.amount.toString() : null,
      currency: e.currency,
      categoryId: e.categoryId,
      notes: e.notes,
      status: e.status,
      reviewReason: e.reviewReason,
      createdAt: e.createdAt.toISOString(),
      receiptIds: e.receipts.map((r) => r.id),
    })),
    receipts: receipts.map((r) => ({
      id: r.id,
      backupFilename: receiptBackupFilename(r.id, r.originalFilename),
      originalFilename: r.originalFilename,
      mimeType: r.mimeType,
      fileSizeBytes: r.fileSizeBytes,
      contentHash: r.contentHash,
      source: r.source,
      driveFileId: r.driveFileId,
      expenseId: r.expenseId,
      extractedMerchant: r.extractedMerchant,
      extractedDate: r.extractedDate ? r.extractedDate.toISOString().slice(0, 10) : null,
      extractedAmount: r.extractedAmount ? r.extractedAmount.toString() : null,
      extractedCurrency: r.extractedCurrency,
      extractedBilledTo: r.extractedBilledTo,
    })),
    importItems: importItems.map((i) => ({
      source: i.source,
      driveFileId: i.driveFileId,
      contentHash: i.contentHash,
      status: i.status,
      reviewReason: i.reviewReason,
      failureReason: i.failureReason,
      originalFilename: i.originalFilename,
      driveFileName: i.driveFileName,
      receiptId: i.receiptId,
      expenseId: i.expenseId,
    })),
  };
}

export function buildLedgerCsv(exportData: BusinessExportV1): string {
  const categoryNameById = new Map(exportData.categories.map((c) => [c.id, c.name]));
  const rows = exportData.expenses.map((e) => ({
    Date: e.transactionDate ?? "",
    Merchant: e.merchant ?? "",
    Amount: e.amount ?? "",
    Currency: e.currency,
    Category: e.categoryId ? categoryNameById.get(e.categoryId) ?? "" : "",
    Status: e.status,
    ReviewReason: e.reviewReason ?? "",
    Notes: e.notes ?? "",
    ReceiptCount: e.receiptIds.length,
  }));

  return stringify(rows, {
    header: true,
    columns: ["Date", "Merchant", "Amount", "Currency", "Category", "Status", "ReviewReason", "Notes", "ReceiptCount"],
  });
}
