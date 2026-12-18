import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withErrorHandling } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { setExpenseReconciled } from "@/server/reconciliationService";

type Params = { params: Promise<{ businessId: string; expenseId: string }> };

const schema = z.object({ reconciled: z.boolean(), sessionId: z.string().uuid().nullable().optional() });

export async function PATCH(req: NextRequest, { params }: Params) {
  return withErrorHandling(async () => {
    const { businessId, expenseId } = await params;
    await requireBusinessContext(businessId);
    const { reconciled, sessionId } = schema.parse(await req.json());
    const expense = await setExpenseReconciled(businessId, expenseId, reconciled, sessionId);
    return NextResponse.json({
      expense: {
        id: expense.id,
        reconciled: expense.reconciled,
        reconciledAt: expense.reconciledAt,
        reconciledSessionId: expense.reconciledSessionId,
      },
    });
  });
}
