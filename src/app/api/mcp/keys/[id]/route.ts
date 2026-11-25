import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSessionUser } from "@/lib/authz";
import { withErrorHandling, HttpError } from "@/lib/http";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const { id } = await params;
    const key = await prisma.mcpApiKey.findFirst({ where: { id, userId: user.id } });
    if (!key) throw new HttpError(404, "API key not found");
    await prisma.mcpApiKey.update({ where: { id }, data: { revokedAt: new Date() } });
    return NextResponse.json({ ok: true });
  });
}
