import { NextRequest, NextResponse } from "next/server";
import { requireMembership, requireSessionUser } from "@/lib/authz";
import { withErrorHandling, HttpError } from "@/lib/http";
import { hmacSign } from "@/lib/crypto";
import { getAuthUrl } from "@/lib/drive/googleDriveClient";

/**
 * Starts the Drive OAuth flow for one business (connections are per
 * business, not per user — see DriveConnection in schema.prisma). The
 * callback URI stays fixed (it's what's registered in Google Cloud
 * Console), so businessId travels through the signed `state` param instead.
 */
export async function GET(req: NextRequest) {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const businessId = req.nextUrl.searchParams.get("businessId");
    if (!businessId) throw new HttpError(400, "Missing businessId");
    await requireMembership(user.id, businessId, { minRole: "OWNER" });

    const secret = process.env.NEXTAUTH_SECRET ?? "";
    const state = `${user.id}.${businessId}.${hmacSign(`${user.id}:${businessId}`, secret)}`;
    const url = getAuthUrl(state);
    return NextResponse.redirect(url);
  });
}
