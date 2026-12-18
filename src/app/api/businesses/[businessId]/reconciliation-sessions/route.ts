import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withErrorHandling } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { createReconciliationSession, listReconciliationSessions } from "@/server/reconciliationService";

type Params = { params: Promise<{ businessId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);
    const sessions = await listReconciliationSessions(businessId);
    return NextResponse.json({ sessions });
  });
}

const createSchema = z.object({ accountName: z.string().min(1) });

export async function POST(req: NextRequest, { params }: Params) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    const { user } = await requireBusinessContext(businessId);
    const { accountName } = createSchema.parse(await req.json());
    const session = await createReconciliationSession(businessId, user.id, accountName);
    return NextResponse.json({ session }, { status: 201 });
  });
}
