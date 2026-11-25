import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSessionUser } from "@/lib/authz";
import { withErrorHandling } from "@/lib/http";

export async function GET() {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const connection = await prisma.driveConnection.findUnique({ where: { userId: user.id } });
    const configured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
    return NextResponse.json({
      driveConfigured: configured,
      connected: Boolean(connection),
      googleAccountEmail: connection?.googleAccountEmail ?? null,
    });
  });
}
