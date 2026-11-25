import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireBusinessContext } from "@/server/routeContext";
import { withErrorHandling } from "@/lib/http";
import { getFolderMappings, setFolderMapping } from "@/server/driveFolderService";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);
    const mappings = await getFolderMappings(businessId);
    return NextResponse.json({ mappings });
  });
}

const schema = z.object({ kind: z.enum(["INBOX", "BACKUP"]), folderId: z.string().min(1) });

export async function POST(req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    const { user } = await requireBusinessContext(businessId, { minRole: "OWNER" });
    const body = schema.parse(await req.json());
    const mapping = await setFolderMapping(businessId, user.id, body.kind, body.folderId);
    return NextResponse.json({ mapping });
  });
}
