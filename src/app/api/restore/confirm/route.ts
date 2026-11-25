import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/authz";
import { withErrorHandling } from "@/lib/http";
import { confirmRestore } from "@/server/restoreService";

const schema = z.object({ restoreJobId: z.string().uuid() });

export async function POST(req: NextRequest) {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const body = schema.parse(await req.json());
    const job = await confirmRestore(body.restoreJobId, user.id);
    return NextResponse.json({ job });
  });
}
