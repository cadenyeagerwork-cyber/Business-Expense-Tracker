import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { getDashboardTotals } from "@/server/expenseService";

export async function GET(req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);
    const sp = req.nextUrl.searchParams;
    const totals = await getDashboardTotals(
      businessId,
      sp.get("dateFrom") ?? undefined,
      sp.get("dateTo") ?? undefined
    );
    return NextResponse.json(totals);
  });
}
