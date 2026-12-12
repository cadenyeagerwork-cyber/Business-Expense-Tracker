import { NextRequest, NextResponse } from "next/server";
import { requireBusinessContext } from "@/server/routeContext";
import { withErrorHandling } from "@/lib/http";
import { getFreshAccessTokenForBusiness } from "@/lib/drive/googleDriveClient";

/**
 * Hands a short-lived Drive access token to the browser so it can open
 * Google Picker for this business's connection. OWNER-only — same gate as
 * configuring folders, since this token can read whatever the owner picks.
 * Never stored client-side beyond the immediate Picker session.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId, { minRole: "OWNER" });
    const accessToken = await getFreshAccessTokenForBusiness(businessId);
    return NextResponse.json({ accessToken });
  });
}
