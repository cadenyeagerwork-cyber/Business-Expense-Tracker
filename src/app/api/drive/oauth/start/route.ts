import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/authz";
import { withErrorHandling } from "@/lib/http";
import { hmacSign } from "@/lib/crypto";
import { getAuthUrl } from "@/lib/drive/googleDriveClient";

export async function GET() {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const secret = process.env.NEXTAUTH_SECRET ?? "";
    const state = `${user.id}.${hmacSign(user.id, secret)}`;
    const url = getAuthUrl(state);
    return NextResponse.redirect(url);
  });
}
