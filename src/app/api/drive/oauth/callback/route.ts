import { NextRequest, NextResponse } from "next/server";
import { requireMembership, requireSessionUser } from "@/lib/authz";
import { withErrorHandling, HttpError } from "@/lib/http";
import { hmacSign, timingSafeEqual } from "@/lib/crypto";
import { handleOAuthCallback } from "@/lib/drive/googleDriveClient";

export async function GET(req: NextRequest) {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const code = req.nextUrl.searchParams.get("code");
    const state = req.nextUrl.searchParams.get("state");
    if (!code || !state) throw new HttpError(400, "Missing OAuth code or state");

    const [stateUserId, businessId, stateSig] = state.split(".");
    if (!stateUserId || !businessId || !stateSig) throw new HttpError(400, "Invalid OAuth state");

    const secret = process.env.NEXTAUTH_SECRET ?? "";
    const expectedSig = hmacSign(`${stateUserId}:${businessId}`, secret);
    if (!timingSafeEqual(stateSig, expectedSig) || stateUserId !== user.id) {
      throw new HttpError(400, "Invalid OAuth state");
    }
    // Re-check membership at completion time too, not just at start —
    // the authorization that matters is "is this user still allowed to
    // connect Drive for this business", not just "did they start the flow".
    await requireMembership(user.id, businessId, { minRole: "OWNER" });

    await handleOAuthCallback(businessId, user.id, code);
    return NextResponse.redirect(new URL("/settings/drive?connected=1", req.url));
  });
}
