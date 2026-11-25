import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { withErrorHandling, HttpError } from "@/lib/http";
import { createBusiness } from "@/server/businessService";

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1),
  businessName: z.string().min(1).optional(),
});

export async function POST(req: NextRequest) {
  return withErrorHandling(async () => {
    const body = schema.parse(await req.json());
    const email = body.email.trim().toLowerCase();

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw new HttpError(409, "An account with that email already exists");

    const passwordHash = await bcrypt.hash(body.password, 12);
    const user = await prisma.user.create({
      data: { email, passwordHash, name: body.name.trim() },
    });

    if (body.businessName) {
      await createBusiness(user.id, body.businessName);
    }

    return NextResponse.json({ id: user.id, email: user.email, name: user.name }, { status: 201 });
  });
}
