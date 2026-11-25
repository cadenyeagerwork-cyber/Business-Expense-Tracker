import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { listReviewItems } from "@/server/importBatchService";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);
    const items = await listReviewItems(businessId);
    return NextResponse.json({ items });
  });
}
