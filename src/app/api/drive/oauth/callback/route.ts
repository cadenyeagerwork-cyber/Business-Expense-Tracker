import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/authz";
import { withErrorHandling, HttpError } from "@/lib/http";
import { hmacSign, timingSafeEqual } from "@/lib/crypto";
import { handleOAuthCallback } from "@/lib/drive/googleDriveClient";

export async function GET(req: NextRequest) {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const code = req.nextUrl.searchParams.get("code");
    const state = req.nextUrl.searchParams.get("state");
    if (!code || !state) throw new HttpError(400, "Missing OAuth code or state");

    const [stateUserId, stateSig] = state.split(".");
    const secret = process.env.NEXTAUTH_SECRET ?? "";
    const expectedSig = hmacSign(stateUserId ?? "", secret);
    if (!stateSig || !timingSafeEqual(stateSig, expectedSig) || stateUserId !== user.id) {
      throw new HttpError(400, "Invalid OAuth state");
    }

    await handleOAuthCallback(user.id, code);
    return NextResponse.redirect(new URL("/settings/drive?connected=1", req.url));
  });
}
