import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { getImportBatchStatus } from "@/server/importBatchService";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ businessId: string; batchId: string }> }
) {
  return withErrorHandling(async () => {
    const { businessId, batchId } = await params;
    await requireBusinessContext(businessId);
    const status = await getImportBatchStatus(businessId, batchId);
    return NextResponse.json(status);
  });
}
