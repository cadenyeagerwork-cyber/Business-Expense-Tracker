import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getSessionUser } from "@/lib/authz";
import { listBusinessesForUser, activeBusinessCookieName } from "@/server/businessService";

export async function requirePageUser() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}

/** For server components/pages: resolves the signed-in user and their
 * active business (cookie-preferred, membership-verified, first-available
 * fallback). Redirects to /businesses/new if the user has no business yet. */
export async function requirePageBusinessContext() {
  const user = await requirePageUser();
  const businesses = await listBusinessesForUser(user.id);
  if (businesses.length === 0) redirect("/businesses/new");

  const cookieStore = await cookies();
  const requestedId = cookieStore.get(activeBusinessCookieName())?.value ?? null;
  const active = businesses.find((b) => b.id === requestedId) ?? businesses[0];

  return { user, businesses, activeBusiness: active };
}
