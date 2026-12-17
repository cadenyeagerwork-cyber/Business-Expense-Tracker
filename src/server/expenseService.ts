import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { isReportableCurrency, normalizeCurrencyCode, sumDecimals } from "@/lib/money";
import { UNCATEGORIZED_KEY } from "@/lib/categories";

export interface ExpenseInput {
  merchant: string;
  transactionDate: string | null; // ISO date (yyyy-mm-dd) or null if unknown
  amount: string | null; // decimal string; negative = refund/credit
  currency: string;
  categoryId?: string | null;
  notes?: string | null;
}

async function getUncategorizedCategoryId(businessId: string): Promise<string> {
  const cat = await prisma.category.findUnique({
    where: { businessId_key: { businessId, key: UNCATEGORIZED_KEY } },
  });
  if (!cat) throw new HttpError(500, "Business is missing its default Uncategorized category");
  return cat.id;
}

/** Shared by manual entry AND the receipt pipeline so status/review rules
 * never diverge between the two paths. */
export function determineExpenseStatus(input: {
  transactionDate: string | null;
  amount: string | null;
  currency: string | null;
}): { status: "POSTED" | "PENDING_REVIEW"; reviewReason: string | null } {
  if (!input.transactionDate) return { status: "PENDING_REVIEW", reviewReason: "MISSING_DATE" };
  if (!input.amount || input.amount.trim() === "") {
    return { status: "PENDING_REVIEW", reviewReason: "MISSING_AMOUNT" };
  }
  const currency = normalizeCurrencyCode(input.currency);
  if (!currency) return { status: "PENDING_REVIEW", reviewReason: "MISSING_CURRENCY" };
  if (!isReportableCurrency(currency)) {
    return { status: "PENDING_REVIEW", reviewReason: "NON_USD_CURRENCY" };
  }
  return { status: "POSTED", reviewReason: null };
}

export async function createExpense(
  businessId: string,
  userId: string,
  input: ExpenseInput,
  opts: { businessPurposeConflict?: boolean } = {}
) {
  if (!input.merchant.trim()) throw new HttpError(400, "Merchant is required");

  const { status, reviewReason: autoReason } = determineExpenseStatus(input);
  const reviewReason = opts.businessPurposeConflict ? "BUSINESS_NAME_CONFLICT" : autoReason;
  const finalStatus = opts.businessPurposeConflict ? "PENDING_REVIEW" : status;

  const categoryId = input.categoryId ?? (await getUncategorizedCategoryId(businessId));
  // Validate the category belongs to this business (never trust client-supplied ids blindly).
  if (input.categoryId) {
    const cat = await prisma.category.findFirst({ where: { id: input.categoryId, businessId } });
    if (!cat) throw new HttpError(400, "Category does not belong to this business");
  }

  const expense = await prisma.expense.create({
    data: {
      businessId,
      merchant: input.merchant.trim(),
      transactionDate: input.transactionDate ? new Date(input.transactionDate) : null,
      amount: input.amount ?? null,
      currency: normalizeCurrencyCode(input.currency) ?? input.currency,
      categoryId,
      notes: input.notes ?? null,
      status: finalStatus,
      reviewReason: reviewReason as Prisma.ExpenseUncheckedCreateInput["reviewReason"],
      createdByUserId: userId,
    },
    include: { category: true },
  });

  if (finalStatus === "POSTED" && input.categoryId) {
    await recordMerchantCategoryConfirmation(businessId, input.merchant, input.categoryId);
  }

  return expense;
}

export async function updateExpense(
  businessId: string,
  expenseId: string,
  input: Partial<ExpenseInput>
) {
  const existing = await prisma.expense.findFirst({ where: { id: expenseId, businessId } });
  if (!existing) throw new HttpError(404, "Expense not found");

  if (input.categoryId) {
    const cat = await prisma.category.findFirst({ where: { id: input.categoryId, businessId } });
    if (!cat) throw new HttpError(400, "Category does not belong to this business");
  }

  const merged = {
    transactionDate:
      input.transactionDate !== undefined
        ? input.transactionDate
        : existing.transactionDate?.toISOString().slice(0, 10) ?? null,
    amount: input.amount !== undefined ? input.amount : existing.amount?.toString() ?? null,
    currency: input.currency !== undefined ? input.currency : existing.currency,
  };

  const { status, reviewReason } = determineExpenseStatus(merged);

  const expense = await prisma.expense.update({
    where: { id: expenseId },
    data: {
      merchant: input.merchant?.trim() ?? existing.merchant,
      transactionDate: merged.transactionDate ? new Date(merged.transactionDate) : null,
      amount: merged.amount,
      currency: normalizeCurrencyCode(merged.currency) ?? merged.currency,
      categoryId: input.categoryId ?? existing.categoryId,
      notes: input.notes !== undefined ? input.notes : existing.notes,
      status,
      reviewReason: reviewReason as Prisma.ExpenseUncheckedUpdateInput["reviewReason"],
    },
    include: { category: true },
  });

  if (status === "POSTED" && expense.merchant && (input.categoryId ?? existing.categoryId)) {
    await recordMerchantCategoryConfirmation(
      businessId,
      expense.merchant,
      (input.categoryId ?? existing.categoryId)!
    );
  }

  return expense;
}

export async function deleteExpense(businessId: string, expenseId: string) {
  const existing = await prisma.expense.findFirst({ where: { id: expenseId, businessId } });
  if (!existing) throw new HttpError(404, "Expense not found");
  await prisma.expense.delete({ where: { id: expenseId } });
}

/** Marks (or unmarks) an expense as reconciled against a bank statement.
 * Purely a checklist flag — never touches status/reviewReason, so it
 * can't interfere with the posted/pending-review rules above. */
export async function setExpenseReconciled(businessId: string, expenseId: string, reconciled: boolean) {
  const existing = await prisma.expense.findFirst({ where: { id: expenseId, businessId } });
  if (!existing) throw new HttpError(404, "Expense not found");
  return prisma.expense.update({
    where: { id: expenseId },
    data: { reconciled, reconciledAt: reconciled ? new Date() : null },
  });
}

export async function recordMerchantCategoryConfirmation(
  businessId: string,
  merchant: string,
  categoryId: string
) {
  const normalized = merchant.trim().toLowerCase();
  if (!normalized) return;
  await prisma.merchantCategoryRule.upsert({
    where: { businessId_merchantNormalized: { businessId, merchantNormalized: normalized } },
    create: { businessId, merchantNormalized: normalized, categoryId, confirmedCount: 1 },
    update: { categoryId, confirmedCount: { increment: 1 }, lastUsedAt: new Date() },
  });
}

export async function suggestCategoryForMerchant(businessId: string, merchant: string) {
  const normalized = merchant.trim().toLowerCase();
  if (!normalized) return null;
  const rule = await prisma.merchantCategoryRule.findUnique({
    where: { businessId_merchantNormalized: { businessId, merchantNormalized: normalized } },
    include: { category: true },
  });
  return rule?.category ?? null;
}

export interface ExpenseListFilters {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  categoryId?: string;
  status?: "POSTED" | "PENDING_REVIEW";
  reconciled?: boolean;
}

export async function listExpenses(businessId: string, filters: ExpenseListFilters) {
  const where: Prisma.ExpenseWhereInput = { businessId };
  if (filters.status) where.status = filters.status;
  if (filters.categoryId) where.categoryId = filters.categoryId;
  if (filters.reconciled !== undefined) where.reconciled = filters.reconciled;
  if (filters.dateFrom || filters.dateTo) {
    where.transactionDate = {};
    if (filters.dateFrom) where.transactionDate.gte = new Date(filters.dateFrom);
    if (filters.dateTo) where.transactionDate.lte = new Date(filters.dateTo);
  }
  if (filters.search) {
    where.OR = [
      { merchant: { contains: filters.search, mode: "insensitive" } },
      { notes: { contains: filters.search, mode: "insensitive" } },
    ];
  }

  return prisma.expense.findMany({
    where,
    include: { category: true, receipts: true },
    orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
  });
}

export async function getDashboardTotals(
  businessId: string,
  dateFrom?: string,
  dateTo?: string
) {
  const where: Prisma.ExpenseWhereInput = { businessId, status: "POSTED" };
  if (dateFrom || dateTo) {
    where.transactionDate = {};
    if (dateFrom) where.transactionDate.gte = new Date(dateFrom);
    if (dateTo) where.transactionDate.lte = new Date(dateTo);
  }

  const expenses = await prisma.expense.findMany({
    where,
    include: { category: true },
  });

  const total = sumDecimals(expenses.map((e) => e.amount));
  const count = expenses.length;

  const byMonth = new Map<string, Array<Prisma.Decimal.Value | null>>();
  const byCategory = new Map<
    string,
    { name: string; cpaAttentionFlag: boolean; amounts: Array<Prisma.Decimal.Value | null> }
  >();

  for (const e of expenses) {
    const monthKey = e.transactionDate ? e.transactionDate.toISOString().slice(0, 7) : "unknown";
    byMonth.set(monthKey, [...(byMonth.get(monthKey) ?? []), e.amount]);

    const catKey = e.categoryId ?? "none";
    const entry = byCategory.get(catKey) ?? {
      name: e.category?.name ?? "Uncategorized",
      cpaAttentionFlag: e.category?.cpaAttentionFlag ?? false,
      amounts: [],
    };
    entry.amounts.push(e.amount);
    byCategory.set(catKey, entry);
  }

  const pendingReviewCount = await prisma.expense.count({
    where: { businessId, status: "PENDING_REVIEW" },
  });

  return {
    total: total.toFixed(2),
    count,
    pendingReviewCount,
    monthly: Array.from(byMonth.entries())
      .map(([month, amounts]) => ({ month, total: sumDecimals(amounts).toFixed(2) }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    byCategory: Array.from(byCategory.entries())
      .map(([categoryId, v]) => ({
        categoryId,
        name: v.name,
        cpaAttentionFlag: v.cpaAttentionFlag,
        total: sumDecimals(v.amounts).toFixed(2),
        count: v.amounts.length,
      }))
      .sort((a, b) => Number(b.total) - Number(a.total)),
  };
}
