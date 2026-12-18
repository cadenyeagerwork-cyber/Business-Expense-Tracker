import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withErrorHandling } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { createExpense, listExpenses, suggestCategoryForMerchant } from "@/server/expenseService";
import { attachDriveReceiptLink } from "@/server/receiptLinkService";

export async function GET(req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);

    const sp = req.nextUrl.searchParams;
    const reconciledParam = sp.get("reconciled");
    const expenses = await listExpenses(businessId, {
      search: sp.get("search") ?? undefined,
      dateFrom: sp.get("dateFrom") ?? undefined,
      dateTo: sp.get("dateTo") ?? undefined,
      categoryId: sp.get("categoryId") ?? undefined,
      status: (sp.get("status") as "POSTED" | "PENDING_REVIEW" | null) ?? undefined,
      reconciled: reconciledParam === null ? undefined : reconciledParam === "true",
      reconciledSessionId: sp.get("reconciledSessionId") ?? undefined,
    });

    return NextResponse.json({ expenses });
  });
}

const createSchema = z.object({
  merchant: z.string().min(1),
  transactionDate: z.string().nullable().optional(),
  amount: z.string().nullable().optional(),
  currency: z.string().default("USD"),
  categoryId: z.string().uuid().nullable().optional(),
  notes: z.string().nullable().optional(),
  receiptDriveLink: z.string().optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    const { user } = await requireBusinessContext(businessId);
    const body = createSchema.parse(await req.json());

    let categoryId = body.categoryId ?? undefined;
    if (!categoryId) {
      const suggestion = await suggestCategoryForMerchant(businessId, body.merchant);
      categoryId = suggestion?.id;
    }

    const expense = await createExpense(businessId, user.id, {
      merchant: body.merchant,
      transactionDate: body.transactionDate ?? null,
      amount: body.amount ?? null,
      currency: body.currency,
      categoryId,
      notes: body.notes ?? null,
    });

    if (body.receiptDriveLink) {
      await attachDriveReceiptLink(businessId, expense.id, body.receiptDriveLink);
    }

    return NextResponse.json({ expense }, { status: 201 });
  });
}
