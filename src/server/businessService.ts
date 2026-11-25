import { prisma } from "@/lib/prisma";
import { DEFAULT_CATEGORIES } from "@/lib/categories";
import { HttpError } from "@/lib/http";

export async function createBusiness(userId: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) throw new HttpError(400, "Business name is required");

  return prisma.$transaction(async (tx) => {
    const business = await tx.business.create({
      data: {
        name: trimmed,
        memberships: {
          create: { userId, role: "OWNER" },
        },
        categories: {
          create: DEFAULT_CATEGORIES.map((c, idx) => ({
            key: c.key,
            name: c.name,
            isSystem: true,
            cpaAttentionFlag: c.cpaAttentionFlag ?? false,
            sortOrder: idx,
          })),
        },
      },
      include: { categories: true },
    });
    return business;
  });
}

export async function listBusinessesForUser(userId: string) {
  const memberships = await prisma.membership.findMany({
    where: { userId },
    include: { business: true },
    orderBy: { createdAt: "asc" },
  });
  return memberships
    .filter((m) => m.business.status === "ACTIVE")
    .map((m) => ({
      id: m.business.id,
      name: m.business.name,
      role: m.role,
      status: m.business.status,
      defaultCurrency: m.business.defaultCurrency,
    }));
}

const ACTIVE_BUSINESS_COOKIE = "activeBusinessId";

export function activeBusinessCookieName() {
  return ACTIVE_BUSINESS_COOKIE;
}

/** Resolve the active business for a user: the requested id if they're a
 * member, otherwise their first available membership. Never trusts the
 * cookie value without re-checking membership server-side. */
export async function resolveActiveBusiness(userId: string, requestedId: string | null) {
  const businesses = await listBusinessesForUser(userId);
  if (businesses.length === 0) return null;
  if (requestedId) {
    const match = businesses.find((b) => b.id === requestedId);
    if (match) return match;
  }
  return businesses[0];
}
