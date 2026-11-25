import { NextRequest, NextResponse } from "next/server";
import { requireBusinessContext } from "@/server/routeContext";
import { withErrorHandling } from "@/lib/http";
import { runBackup } from "@/server/backupService";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    const { user } = await requireBusinessContext(businessId);
    const snapshot = await runBackup(businessId, "MANUAL", user.id);
    return NextResponse.json({ snapshot });
  });
}
