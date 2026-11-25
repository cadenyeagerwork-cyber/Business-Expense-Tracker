import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireSessionUser } from "@/lib/authz";
import { withErrorHandling } from "@/lib/http";
import { generateApiKey } from "@/lib/mcpAuth";

export async function GET() {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const keys = await prisma.mcpApiKey.findMany({
      where: { userId: user.id },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true, revokedAt: true },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ keys });
  });
}

const schema = z.object({ name: z.string().min(1) });

export async function POST(req: NextRequest) {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const body = schema.parse(await req.json());
    const { plaintext, hash } = generateApiKey();

    const key = await prisma.mcpApiKey.create({
      data: { userId: user.id, name: body.name, keyHash: hash },
    });

    // The plaintext key is returned exactly once — it is never stored or
    // retrievable again, only its hash is.
    return NextResponse.json({ id: key.id, name: key.name, apiKey: plaintext }, { status: 201 });
  });
}
