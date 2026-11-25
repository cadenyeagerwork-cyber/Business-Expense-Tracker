import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withErrorHandling, HttpError } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { retryImportItem } from "@/server/receiptPipeline";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ businessId: string; itemId: string }> }
) {
  return withErrorHandling(async () => {
    const { businessId, itemId } = await params;
    await requireBusinessContext(businessId);

    const item = await prisma.importItem.findFirst({ where: { id: itemId, businessId } });
    if (!item) throw new HttpError(404, "Import item not found");

    const result = await retryImportItem(itemId);
    return NextResponse.json({ item: result });
  });
}
