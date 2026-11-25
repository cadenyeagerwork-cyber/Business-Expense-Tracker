import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireBusinessContext } from "@/server/routeContext";
import { withErrorHandling } from "@/lib/http";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);
    const business = await prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: {
        backupScheduleEnabled: true,
        backupScheduleFrequency: true,
        backupScheduleHourUtc: true,
        backupNextRunAt: true,
        backupLastRunAt: true,
      },
    });
    return NextResponse.json(business);
  });
}

const schema = z.object({
  enabled: z.boolean(),
  frequency: z.enum(["DAILY", "WEEKLY"]).optional(),
  hourUtc: z.number().int().min(0).max(23).optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId, { minRole: "OWNER" });
    const body = schema.parse(await req.json());

    const business = await prisma.business.update({
      where: { id: businessId },
      data: {
        backupScheduleEnabled: body.enabled,
        ...(body.frequency ? { backupScheduleFrequency: body.frequency } : {}),
        ...(body.hourUtc !== undefined ? { backupScheduleHourUtc: body.hourUtc } : {}),
        backupNextRunAt: null, // recompute on next cron tick
      },
    });
    return NextResponse.json({ business });
  });
}
