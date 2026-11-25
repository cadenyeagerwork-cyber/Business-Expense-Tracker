import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { createBusiness } from "@/server/businessService";

export async function createUser(email: string, name = "Test User") {
  return prisma.user.create({
    data: { email, name, passwordHash: await bcrypt.hash("password123", 4) },
  });
}

export async function createUserWithBusiness(email: string, businessName: string) {
  const user = await createUser(email);
  const business = await createBusiness(user.id, businessName);
  return { user, business };
}

export async function addMember(userId: string, businessId: string, role: "OWNER" | "MEMBER" = "MEMBER") {
  return prisma.membership.create({ data: { userId, businessId, role } });
}

export async function getUncategorizedId(businessId: string): Promise<string> {
  const cat = await prisma.category.findUniqueOrThrow({
    where: { businessId_key: { businessId, key: "uncategorized" } },
  });
  return cat.id;
}
