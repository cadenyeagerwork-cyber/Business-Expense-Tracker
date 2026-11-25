import Link from "next/link";
import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { getDashboardTotals } from "@/server/expenseService";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ dateFrom?: string; dateTo?: string }>;
}) {
  const { businesses, activeBusiness } = await requirePageBusinessContext();
  const { dateFrom, dateTo } = await searchParams;

  const totals = await getDashboardTotals(activeBusiness.id, dateFrom, dateTo);

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Dashboard — {activeBusiness.name}</h1>

        <form method="get" className="card" style={{ display: "flex", gap: "1rem", alignItems: "flex-end" }}>
          <label>
            From
            <input type="date" name="dateFrom" defaultValue={dateFrom ?? ""} />
          </label>
          <label>
            To
            <input type="date" name="dateTo" defaultValue={dateTo ?? ""} />
          </label>
          <button type="submit">Apply</button>
          {(dateFrom || dateTo) && (
            <Link href="/dashboard">
              <button type="button" className="secondary">
                Clear
              </button>
            </Link>
          )}
        </form>

        <div className="stat-row">
          <div className="stat-tile">
            <div className="label">Total recorded</div>
            <div className="value">${totals.total}</div>
          </div>
          <div className="stat-tile">
            <div className="label">Expense count</div>
            <div className="value">{totals.count}</div>
          </div>
          <div className="stat-tile">
            <div className="label">Pending review</div>
            <div className="value">{totals.pendingReviewCount}</div>
          </div>
        </div>

        <div className="card">
          <h2>Monthly spending</h2>
          <table className="data-table">
            <thead>
              <tr>
                <th>Month</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {totals.monthly.map((m) => (
                <tr key={m.month}>
                  <td>{m.month}</td>
                  <td>${m.total}</td>
                </tr>
              ))}
              {totals.monthly.length === 0 && (
                <tr>
                  <td colSpan={2} className="muted">
                    No posted expenses in this range.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h2>By category</h2>
          <table className="data-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Total</th>
                <th>Count</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {totals.byCategory.map((c) => (
                <tr key={c.categoryId}>
                  <td>
                    {c.name} {c.cpaAttentionFlag && <span className="badge warn">CPA review</span>}
                  </td>
                  <td>${c.total}</td>
                  <td>{c.count}</td>
                  <td>
                    <Link href={`/expenses?categoryId=${c.categoryId}`}>View transactions</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
