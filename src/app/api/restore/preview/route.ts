import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/authz";
import { withErrorHandling, HttpError } from "@/lib/http";
import { previewRestoreFromZip } from "@/server/restoreService";

export async function POST(req: NextRequest) {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No snapshot ZIP file provided");

    const buffer = Buffer.from(await file.arrayBuffer());
    const preview = await previewRestoreFromZip(buffer, user.id);
    return NextResponse.json(preview);
  });
}
