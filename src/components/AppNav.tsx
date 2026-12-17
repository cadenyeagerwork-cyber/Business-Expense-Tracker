import Link from "next/link";
import { BusinessSwitcher } from "@/components/BusinessSwitcher";
import { SignOutButton } from "@/components/SignOutButton";
import type { BusinessOption } from "@/components/BusinessSwitcher";

export function AppNav({ businesses, activeId }: { businesses: BusinessOption[]; activeId: string | null }) {
  return (
    <nav className="app-nav">
      <span className="app-nav-brand">Expense Tracker</span>
      {activeId && <BusinessSwitcher businesses={businesses} activeId={activeId} />}
      <Link href="/dashboard">Dashboard</Link>
      <Link href="/expenses">Expenses</Link>
      <Link href="/reconcile">Reconcile</Link>
      <Link href="/receipts/upload">Upload Receipts</Link>
      <Link href="/review">Review</Link>
      <Link href="/settings/categories">Categories</Link>
      <Link href="/reports">Tax Reports</Link>
      <Link href="/settings/drive">Drive & Backups</Link>
      <Link href="/restore">Restore</Link>
      <Link href="/settings/mcp">MCP Keys</Link>
      <Link href="/businesses/new">+ New Business</Link>
      <span style={{ flex: 1 }} />
      <SignOutButton />
    </nav>
  );
}
