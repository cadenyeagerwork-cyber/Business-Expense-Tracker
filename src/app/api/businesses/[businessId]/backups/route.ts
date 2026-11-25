import { NextRequest, NextResponse } from "next/server";
import { requireBusinessContext } from "@/server/routeContext";
import { withErrorHandling } from "@/lib/http";
import { getBackupHistory } from "@/server/backupService";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);
    const history = await getBackupHistory(businessId);
    return NextResponse.json(history);
  });
}
