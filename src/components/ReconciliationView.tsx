"use client";

import { useState, useEffect, useCallback } from "react";

interface RawExpense {
  id: string;
  transactionDate: string | null;
  merchant: string | null;
  amount: string | null;
  currency: string;
  category: string | null;
  reconciled: boolean;
}

export function ReconciliationView({ businessId }: { businessId: string }) {
  const today = new Date().toISOString().slice(0, 10);
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const [dateFrom, setDateFrom] = useState(firstOfMonth);
  const [dateTo, setDateTo] = useState(today);
  const [expenses, setExpenses] = useState<RawExpense[]>([]);
  const [loading, setLoading] = useState(false);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ dateFrom, dateTo });
    const res = await fetch(`/api/businesses/${businessId}/expenses?${params}`);
    const body = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(body.error ?? "Could not load expenses");
      return;
    }
    setExpenses(
      (body.expenses as Array<RawExpense & { category: { name: string } | null }>).map((e) => ({
        id: e.id,
        transactionDate: e.transactionDate,
        merchant: e.merchant,
        amount: e.amount,
        currency: e.currency,
        category: e.category?.name ?? null,
        reconciled: e.reconciled,
      }))
    );
  }, [businessId, dateFrom, dateTo]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- simple data fetch on mount
    load();
  }, [load]);

  async function toggle(expenseId: string, reconciled: boolean) {
    setExpenses((prev) => prev.map((e) => (e.id === expenseId ? { ...e, reconciled } : e)));
    setPendingIds((prev) => new Set(prev).add(expenseId));
    const res = await fetch(`/api/businesses/${businessId}/expenses/${expenseId}/reconcile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reconciled }),
    });
    setPendingIds((prev) => {
      const next = new Set(prev);
      next.delete(expenseId);
      return next;
    });
    if (!res.ok) {
      setExpenses((prev) => prev.map((e) => (e.id === expenseId ? { ...e, reconciled: !reconciled } : e)));
    }
  }

  const reconciledCount = expenses.filter((e) => e.reconciled).length;

  return (
    <>
      <form
        className="card"
        style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "flex-end" }}
        onSubmit={(e) => {
          e.preventDefault();
          load();
        }}
      >
        <label>
          From
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </label>
        <button type="submit" disabled={loading}>
          {loading ? "Loading..." : "Load expenses"}
        </button>
        <span className="muted">
          {reconciledCount} of {expenses.length} reconciled
        </span>
      </form>

      {error && <p className="error-text">{error}</p>}

      <table className="data-table">
        <thead>
          <tr>
            <th></th>
            <th>Date</th>
            <th>Merchant</th>
            <th>Amount</th>
            <th>Category</th>
          </tr>
        </thead>
        <tbody>
          {expenses.map((e) => (
            <tr key={e.id} style={e.reconciled ? { opacity: 0.6 } : undefined}>
              <td>
                <input
                  type="checkbox"
                  checked={e.reconciled}
                  disabled={pendingIds.has(e.id)}
                  onChange={(ev) => toggle(e.id, ev.target.checked)}
                />
              </td>
              <td>{e.transactionDate ? e.transactionDate.slice(0, 10) : <span className="muted">unknown</span>}</td>
              <td>{e.merchant ?? <span className="muted">unknown merchant</span>}</td>
              <td>
                {e.amount ? (
                  `${Number(e.amount) < 0 ? "-" : ""}$${Math.abs(Number(e.amount)).toFixed(2)} ${e.currency}`
                ) : (
                  <span className="muted">unknown</span>
                )}
              </td>
              <td>{e.category ?? "Uncategorized"}</td>
            </tr>
          ))}
          {expenses.length === 0 && !loading && (
            <tr>
              <td colSpan={5} className="muted">
                No expenses in this date range.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}
