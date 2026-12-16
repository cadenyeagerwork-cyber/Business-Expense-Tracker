import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withErrorHandling } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { attachDriveReceiptLink } from "@/server/receiptLinkService";

type Params = { params: Promise<{ businessId: string; expenseId: string }> };

const schema = z.object({ driveLink: z.string().min(1) });

export async function POST(req: NextRequest, { params }: Params) {
  return withErrorHandling(async () => {
    const { businessId, expenseId } = await params;
    await requireBusinessContext(businessId);
    const { driveLink } = schema.parse(await req.json());
    const receipt = await attachDriveReceiptLink(businessId, expenseId, driveLink);
    return NextResponse.json({ receipt }, { status: 201 });
  });
}
