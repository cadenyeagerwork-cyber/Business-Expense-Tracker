import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/server/routeContext";
import { withErrorHandling } from "@/lib/http";

/** Disconnects this business's Drive account (e.g. to switch to a
 * different Google account). Also clears its folder mappings — they're
 * meaningless pointing at an account that's no longer connected, and a
 * fresh connection may not even have access to the same folders. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId, { minRole: "OWNER" });

    await prisma.$transaction([
      prisma.driveFolderMapping.deleteMany({ where: { businessId } }),
      prisma.driveConnection.deleteMany({ where: { businessId } }),
    ]);

    return NextResponse.json({ ok: true });
  });
}
