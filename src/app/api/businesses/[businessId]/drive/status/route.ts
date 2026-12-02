import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/server/routeContext";
import { withErrorHandling } from "@/lib/http";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);

    const connection = await prisma.driveConnection.findUnique({ where: { businessId } });
    const configured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
    return NextResponse.json({
      driveConfigured: configured,
      connected: Boolean(connection),
      googleAccountEmail: connection?.googleAccountEmail ?? null,
    });
  });
}
