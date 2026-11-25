import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/authz";
import { withErrorHandling } from "@/lib/http";
import { createBusiness, listBusinessesForUser } from "@/server/businessService";

export async function GET() {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const businesses = await listBusinessesForUser(user.id);
    return NextResponse.json({ businesses });
  });
}

const createSchema = z.object({ name: z.string().min(1) });

export async function POST(req: NextRequest) {
  return withErrorHandling(async () => {
    const user = await requireSessionUser();
    const body = createSchema.parse(await req.json());
    const business = await createBusiness(user.id, body.name);
    return NextResponse.json({ id: business.id, name: business.name }, { status: 201 });
  });
}
