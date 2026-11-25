import { NextRequest, NextResponse } from "next/server";
import { verifyLocalFileToken } from "@/lib/storage/local";
import { getStorageAdapter } from "@/lib/storage";

/**
 * Serves locally-stored objects via a short-lived signed URL (the local
 * equivalent of an S3 presigned URL). Authorization happens when the URL is
 * minted (see getSignedDownloadUrl callers, which all go through
 * requireMembership first) — this endpoint only verifies the signature and
 * expiry, exactly like a cloud provider's presigned URL endpoint would.
 * Only reachable when STORAGE_DRIVER=local (dev/test).
 */
export async function GET(req: NextRequest) {
  if ((process.env.STORAGE_DRIVER ?? "local") !== "local") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const key = req.nextUrl.searchParams.get("key");
  const expires = req.nextUrl.searchParams.get("expires");
  const sig = req.nextUrl.searchParams.get("sig");
  const filename = req.nextUrl.searchParams.get("filename");

  if (!key || !expires || !sig) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  const expiresNum = Number(expires);
  if (!Number.isFinite(expiresNum) || !verifyLocalFileToken(key, expiresNum, sig)) {
    return NextResponse.json({ error: "Invalid or expired link" }, { status: 403 });
  }

  try {
    const storage = await getStorageAdapter();
    const data = await storage.getObject(key);
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": filename ? `attachment; filename="${filename}"` : "attachment",
      },
    });
  } catch {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }
}
