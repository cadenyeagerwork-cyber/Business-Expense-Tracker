import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser, requireMembership } from "@/lib/authz";
import { withErrorHandling } from "@/lib/http";
import { activeBusinessCookieName } from "@/server/businessService";

const schema = z.object({ businessId: z.string().uuid() });

export async function POST(req: NextRequest) {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const body = schema.parse(await req.json());
    await requireMembership(user.id, body.businessId);

    const res = NextResponse.json({ ok: true });
    res.cookies.set(activeBusinessCookieName(), body.businessId, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return res;
  });
}
