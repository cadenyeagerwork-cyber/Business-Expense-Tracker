import { NextRequest, NextResponse } from "next/server";
import { requireBusinessContext } from "@/server/routeContext";
import { withErrorHandling } from "@/lib/http";
import { startDriveImport } from "@/server/driveImportService";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    const { user } = await requireBusinessContext(businessId);
    const result = await startDriveImport(businessId, user.id);
    return NextResponse.json(result);
  });
}
