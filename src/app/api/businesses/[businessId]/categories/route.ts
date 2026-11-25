import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withErrorHandling, HttpError } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);
    const categories = await prisma.category.findMany({
      where: { businessId },
      orderBy: [{ isSystem: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
    });
    return NextResponse.json({ categories });
  });
}

const createSchema = z.object({ name: z.string().min(1) });

export async function POST(req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);
    const body = createSchema.parse(await req.json());

    const key = body.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (!key) throw new HttpError(400, "Invalid category name");

    const existing = await prisma.category.findUnique({ where: { businessId_key: { businessId, key } } });
    if (existing) throw new HttpError(409, "A category with that name already exists");

    const maxSort = await prisma.category.aggregate({ where: { businessId }, _max: { sortOrder: true } });

    const category = await prisma.category.create({
      data: {
        businessId,
        key,
        name: body.name.trim(),
        isSystem: false,
        sortOrder: (maxSort._max.sortOrder ?? 0) + 1,
      },
    });
    return NextResponse.json({ category }, { status: 201 });
  });
}
