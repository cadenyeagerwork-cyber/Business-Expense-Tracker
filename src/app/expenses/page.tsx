import Link from "next/link";
import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { listExpenses } from "@/server/expenseService";
import { prisma } from "@/lib/prisma";
import { ReceiptLinkButton } from "@/components/ReceiptLinkButton";

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; categoryId?: string; dateFrom?: string; dateTo?: string; status?: string }>;
}) {
  const { businesses, activeBusiness } = await requirePageBusinessContext();
  const sp = await searchParams;

  const [expenses, categories] = await Promise.all([
    listExpenses(activeBusiness.id, {
      search: sp.search,
      categoryId: sp.categoryId,
      dateFrom: sp.dateFrom,
      dateTo: sp.dateTo,
      status: sp.status as "POSTED" | "PENDING_REVIEW" | undefined,
    }),
    prisma.category.findMany({ where: { businessId: activeBusiness.id }, orderBy: { sortOrder: "asc" } }),
  ]);

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h1>Expenses — {activeBusiness.name}</h1>
          <Link href="/expenses/new">
            <button type="button">+ Add expense</button>
          </Link>
        </div>

        <form method="get" className="card" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "flex-end" }}>
          <label>
            Search
            <input type="text" name="search" defaultValue={sp.search ?? ""} placeholder="Merchant or notes" />
          </label>
          <label>
            Category
            <select name="categoryId" defaultValue={sp.categoryId ?? ""}>
              <option value="">All</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            From
            <input type="date" name="dateFrom" defaultValue={sp.dateFrom ?? ""} />
          </label>
          <label>
            To
            <input type="date" name="dateTo" defaultValue={sp.dateTo ?? ""} />
          </label>
          <label>
            Status
            <select name="status" defaultValue={sp.status ?? ""}>
              <option value="">All</option>
              <option value="POSTED">Posted</option>
              <option value="PENDING_REVIEW">Pending review</option>
            </select>
          </label>
          <button type="submit">Filter</button>
        </form>

        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Merchant</th>
              <th>Amount</th>
              <th>Category</th>
              <th>Status</th>
              <th>Reconciled</th>
              <th>Receipts</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((e) => (
              <tr key={e.id}>
                <td>{e.transactionDate ? e.transactionDate.toISOString().slice(0, 10) : <span className="muted">unknown</span>}</td>
                <td>{e.merchant ?? <span className="muted">unknown merchant</span>}</td>
                <td>
                  {e.amount
                    ? `${Number(e.amount) < 0 ? "-" : ""}$${Math.abs(Number(e.amount)).toFixed(2)} ${e.currency}`
                    : <span className="muted">unknown</span>}
                </td>
                <td>{e.category?.name ?? "Uncategorized"}</td>
                <td>
                  {e.status === "POSTED" ? (
                    <span className="badge ok">Posted</span>
                  ) : (
                    <span className="badge warn">{e.reviewReason ?? "Needs review"}</span>
                  )}
                </td>
                <td>{e.reconciled ? <span className="badge ok">✓</span> : <span className="muted">—</span>}</td>
                <td>
                  {e.receipts.map((r) => (
                    <ReceiptLinkButton key={r.id} businessId={activeBusiness.id} receiptId={r.id} label={r.originalFilename} />
                  ))}
                </td>
                <td>
                  <Link href={`/expenses/${e.id}/edit`}>Edit</Link>
                </td>
              </tr>
            ))}
            {expenses.length === 0 && (
              <tr>
                <td colSpan={8} className="muted">
                  No expenses match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </main>
    </div>
  );
}
