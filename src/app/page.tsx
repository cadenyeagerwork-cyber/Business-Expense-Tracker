import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/authz";

export default async function HomePage() {
  const user = await getSessionUser();
  redirect(user ? "/dashboard" : "/login");
}
