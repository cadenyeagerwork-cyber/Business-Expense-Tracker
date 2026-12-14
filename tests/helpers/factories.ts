import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { createBusiness } from "@/server/businessService";
import { encryptSecret } from "@/lib/crypto";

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

/** Seeds a real DriveConnection row. Needed on top of
 * __setDriveClientFactoryForTests whenever a test must exercise
 * connection-aware code paths (anything that checks whether a business
 * has actually connected Drive, not just code that unconditionally calls
 * getDriveClientForBusiness) — the fake-client factory override bypasses
 * the DB lookup entirely, so without this the DriveConnection table stays
 * empty regardless of what the fake client is configured to do. */
export async function seedDriveConnection(businessId: string, email: string) {
  return prisma.driveConnection.create({
    data: {
      businessId,
      googleAccountEmail: email,
      accessToken: encryptSecret("fake-access-token"),
      refreshToken: encryptSecret("fake-refresh-token"),
      tokenExpiry: new Date(Date.now() + 3600_000),
      scope: "drive.file",
    },
  });
}
