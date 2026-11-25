import { prisma } from "@/lib/prisma";
import { sumDecimals } from "@/lib/money";
import type { TaxReportData } from "@/server/pdf/taxReportPdf";

export async function buildTaxReportData(businessId: string, taxYear: number): Promise<TaxReportData> {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: businessId } });
  const periodStart = `${taxYear}-01-01`;
  const periodEnd = `${taxYear}-12-31`;

  const posted = await prisma.expense.findMany({
    where: {
      businessId,
      status: "POSTED",
      transactionDate: { gte: new Date(periodStart), lte: new Date(periodEnd) },
    },
    include: { category: true, receipts: true },
    orderBy: { transactionDate: "asc" },
  });

  const reviewItems = await prisma.expense.findMany({
    where: { businessId, status: "PENDING_REVIEW" },
    orderBy: { createdAt: "asc" },
  });

  const grandTotal = sumDecimals(posted.map((e) => e.amount)).toFixed(2);

  const byCategory = new Map<string, { name: string; cpaAttentionFlag: boolean; amounts: Array<string | null>; count: number }>();
  for (const e of posted) {
    const key = e.categoryId ?? "none";
    const entry = byCategory.get(key) ?? {
      name: e.category?.name ?? "Uncategorized",
      cpaAttentionFlag: e.category?.cpaAttentionFlag ?? false,
      amounts: [],
      count: 0,
    };
    entry.amounts.push(e.amount?.toString() ?? null);
    entry.count += 1;
    byCategory.set(key, entry);
  }

  return {
    businessName: business.name,
    taxYear,
    periodStart,
    periodEnd,
    grandTotal,
    generatedAt: new Date().toISOString(),
    categoryTotals: Array.from(byCategory.values())
      .map((c) => ({
        name: c.name,
        total: sumDecimals(c.amounts).toFixed(2),
        count: c.count,
        cpaAttentionFlag: c.cpaAttentionFlag,
      }))
      .sort((a, b) => Number(b.total) - Number(a.total)),
    ledger: posted.map((e) => ({
      date: e.transactionDate ? e.transactionDate.toISOString().slice(0, 10) : "",
      merchant: e.merchant ?? "",
      category: e.category?.name ?? "Uncategorized",
      amount: e.amount?.toFixed(2) ?? "0.00",
      currency: e.currency,
      receiptCount: e.receipts.length,
      notes: e.notes,
    })),
    reviewItems: reviewItems.map((e) => ({
      merchant: e.merchant ?? "unknown",
      date: e.transactionDate ? e.transactionDate.toISOString().slice(0, 10) : "unknown",
      amount: e.amount?.toFixed(2) ?? "",
      currency: e.currency,
      reason: e.reviewReason ?? "incomplete",
    })),
  };
}
