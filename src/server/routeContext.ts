import type { MembershipRole } from "@prisma/client";
import { requireSessionUser, requireMembership } from "@/lib/authz";

/** Standard chokepoint for every business-scoped web route: resolves the
 * signed-in user and enforces membership (and optional min role) on the
 * businessId taken from the URL path, never from a client-trusted cookie. */
export async function requireBusinessContext(businessId: string, opts: { minRole?: MembershipRole } = {}) {
  const user = await requireSessionUser();
  const membership = await requireMembership(user.id, businessId, opts);
  return { user, membership };
}
