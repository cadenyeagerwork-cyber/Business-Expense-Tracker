import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withErrorHandling, HttpError } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { updateExpense, deleteExpense } from "@/server/expenseService";

type Params = { params: Promise<{ businessId: string; expenseId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  return withErrorHandling(async () => {
    const { businessId, expenseId } = await params;
    await requireBusinessContext(businessId);
    const expense = await prisma.expense.findFirst({
      where: { id: expenseId, businessId },
      include: { category: true, receipts: true },
    });
    if (!expense) throw new HttpError(404, "Expense not found");
    return NextResponse.json({ expense });
  });
}

const updateSchema = z.object({
  merchant: z.string().min(1).optional(),
  transactionDate: z.string().nullable().optional(),
  amount: z.string().nullable().optional(),
  currency: z.string().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  notes: z.string().nullable().optional(),
});

export async function PATCH(req: NextRequest, { params }: Params) {
  return withErrorHandling(async () => {
    const { businessId, expenseId } = await params;
    await requireBusinessContext(businessId);
    const body = updateSchema.parse(await req.json());
    const expense = await updateExpense(businessId, expenseId, body);
    return NextResponse.json({ expense });
  });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  return withErrorHandling(async () => {
    const { businessId, expenseId } = await params;
    await requireBusinessContext(businessId);
    await deleteExpense(businessId, expenseId);
    return NextResponse.json({ ok: true });
  });
}
