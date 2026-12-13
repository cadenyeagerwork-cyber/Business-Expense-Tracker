import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withErrorHandling, HttpError } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { getStorageAdapter } from "@/lib/storage";
import { driveEmbedUrl } from "@/lib/drive/driveLinks";

type Params = { params: Promise<{ businessId: string; receiptId: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  return withErrorHandling(async () => {
    const { businessId, receiptId } = await params;
    // Authorize BEFORE touching storage — membership check happens first,
    // and the receipt lookup itself is scoped to businessId so a receipt
    // belonging to another business can never be addressed this way.
    await requireBusinessContext(businessId);

    const receipt = await prisma.receipt.findFirst({ where: { id: receiptId, businessId } });
    if (!receipt) throw new HttpError(404, "Receipt not found");

    if (receipt.storageKey) {
      const storage = await getStorageAdapter();
      const url = await storage.getSignedDownloadUrl(receipt.storageKey, {
        expiresInSeconds: 300,
        filename: receipt.originalFilename,
      });
      return NextResponse.json({ url, expiresInSeconds: 300, external: false });
    }

    if (receipt.driveFileId) {
      // Reference-mode receipt: no stored copy, so hand back a Drive
      // embed link instead, for the same in-app preview modal. Membership
      // on OUR side is already verified above; whether the viewer can
      // actually see it depends on that file's own Drive sharing /
      // whether they're signed into a Google account with access, which
      // is outside our control.
      return NextResponse.json({ url: driveEmbedUrl(receipt.driveFileId), external: true });
    }

    throw new HttpError(500, "This receipt has no stored copy and no Drive reference");
  });
}
