import { getServerSession } from "next-auth";
import type { MembershipRole } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";

export interface AuthedUser {
  id: string;
  email: string;
  name: string;
}

/**
 * Resolves the signed-in user from the NextAuth session. Used by every
 * web-facing API route. MCP routes use `authenticateApiKey` instead (see
 * src/lib/mcpAuth.ts) but funnel into the same `requireMembership` check
 * below so permission logic is never duplicated.
 */
export async function getSessionUser(): Promise<AuthedUser | null> {
  const session = await getServerSession(authOptions);
  const id = (session?.user as { id?: string } | undefined)?.id;
  if (!id || !session?.user?.email) return null;
  return { id, email: session.user.email, name: session.user.name ?? "" };
}

export async function requireSessionUser(): Promise<AuthedUser> {
  const user = await getSessionUser();
  if (!user) throw new HttpError(401, "Not signed in");
  return user;
}

const ROLE_RANK: Record<MembershipRole, number> = {
  MEMBER: 1,
  OWNER: 2,
};

/**
 * Enforces business membership (and optionally a minimum role) server-side.
 * This is the single chokepoint every expense/receipt/dashboard/export/
 * backup/restore/MCP operation must go through before touching business data.
 *
 * Returns 403 for a user who is authenticated but not a member of the
 * requested business — this is the behavior exercised by the "user who
 * belongs to only one business" acceptance test.
 */
export async function requireMembership(
  userId: string,
  businessId: string,
  opts: { minRole?: MembershipRole } = {}
) {
  const membership = await prisma.membership.findUnique({
    where: { userId_businessId: { userId, businessId } },
  });

  if (!membership) {
    throw new HttpError(403, "You do not have access to this business");
  }

  if (opts.minRole && ROLE_RANK[membership.role] < ROLE_RANK[opts.minRole]) {
    throw new HttpError(403, `This action requires the ${opts.minRole} role`);
  }

  return membership;
}

export async function listMemberBusinessIds(userId: string): Promise<string[]> {
  const memberships = await prisma.membership.findMany({
    where: { userId },
    select: { businessId: true },
  });
  return memberships.map((m) => m.businessId);
}
