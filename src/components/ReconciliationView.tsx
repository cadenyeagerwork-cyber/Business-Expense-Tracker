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

interface ReconciliationSessionOption {
  id: string;
  accountName: string;
  createdAt: string;
  reconciledCount: number;
}

export function ReconciliationView({ businessId }: { businessId: string }) {
  const today = new Date().toISOString().slice(0, 10);
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const [dateFrom, setDateFrom] = useState(firstOfMonth);
  const [dateTo, setDateTo] = useState(today);
  const [showReconciledToo, setShowReconciledToo] = useState(false);
  const [expenses, setExpenses] = useState<RawExpense[]>([]);
  const [loading, setLoading] = useState(false);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<ReconciliationSessionOption[]>([]);
  const [activeSessionId, setActiveSessionId] = useState("");
  const [newAccountName, setNewAccountName] = useState("");
  const [startingSession, setStartingSession] = useState(false);

  const loadSessions = useCallback(async () => {
    const res = await fetch(`/api/businesses/${businessId}/reconciliation-sessions`);
    const body = await res.json().catch(() => ({}));
    if (res.ok) setSessions(body.sessions ?? []);
  }, [businessId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ dateFrom, dateTo });
    if (!showReconciledToo) params.set("reconciled", "false");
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
  }, [businessId, dateFrom, dateTo, showReconciledToo]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- simple data fetch on mount
    loadSessions();
    load();
  }, [load, loadSessions]);

  async function startSession() {
    const accountName = newAccountName.trim();
    if (!accountName) return;
    setStartingSession(true);
    setError(null);
    const res = await fetch(`/api/businesses/${businessId}/reconciliation-sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountName }),
    });
    const body = await res.json().catch(() => ({}));
    setStartingSession(false);
    if (!res.ok) {
      setError(body.error ?? "Could not start a new session");
      return;
    }
    setSessions((prev) => [{ ...body.session, reconciledCount: 0 }, ...prev]);
    setActiveSessionId(body.session.id);
    setNewAccountName("");
  }

  async function toggle(expenseId: string, reconciled: boolean) {
    setPendingIds((prev) => new Set(prev).add(expenseId));
    const res = await fetch(`/api/businesses/${businessId}/expenses/${expenseId}/reconcile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reconciled, sessionId: reconciled ? activeSessionId || null : null }),
    });
    setPendingIds((prev) => {
      const next = new Set(prev);
      next.delete(expenseId);
      return next;
    });
    if (!res.ok) return;

    if (reconciled && !showReconciledToo) {
      // Default view only ever shows unreconciled expenses — once checked,
      // it drops out immediately, same as it would on the next load.
      setExpenses((prev) => prev.filter((e) => e.id !== expenseId));
    } else {
      setExpenses((prev) => prev.map((e) => (e.id === expenseId ? { ...e, reconciled } : e)));
    }

    if (reconciled && activeSessionId) {
      setSessions((prev) =>
        prev.map((s) => (s.id === activeSessionId ? { ...s, reconciledCount: s.reconciledCount + 1 } : s))
      );
    }
  }

  const reconciledCount = expenses.filter((e) => e.reconciled).length;
  const activeSession = sessions.find((s) => s.id === activeSessionId);

  return (
    <>
      <div className="card" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "flex-end" }}>
        <label>
          Reconciliation session
          <select value={activeSessionId} onChange={(e) => setActiveSessionId(e.target.value)}>
            <option value="">— No session (just check off) —</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.accountName} — started {s.createdAt.slice(0, 10)} ({s.reconciledCount} reconciled)
              </option>
            ))}
          </select>
        </label>
        <label>
          Start a new session
          <input
            type="text"
            placeholder="e.g. Chase ...0745"
            value={newAccountName}
            onChange={(e) => setNewAccountName(e.target.value)}
          />
        </label>
        <button type="button" onClick={startSession} disabled={startingSession || !newAccountName.trim()}>
          {startingSession ? "Starting..." : "Start session"}
        </button>
      </div>
      {activeSession && (
        <p className="muted">
          Checking a box now marks it reconciled under <strong>{activeSession.accountName}</strong>.
        </p>
      )}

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
        <label style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
          <input
            type="checkbox"
            checked={showReconciledToo}
            onChange={(e) => setShowReconciledToo(e.target.checked)}
          />
          Show already-reconciled too
        </label>
        <button type="submit" disabled={loading}>
          {loading ? "Loading..." : "Load expenses"}
        </button>
        <span className="muted">
          {reconciledCount} of {expenses.length} reconciled
          {showReconciledToo ? "" : " — already-reconciled expenses are hidden"}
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
