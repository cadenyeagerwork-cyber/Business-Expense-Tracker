"use client";

import { useState } from "react";

interface ReportData {
  businessName: string;
  taxYear: number;
  periodStart: string;
  periodEnd: string;
  grandTotal: string;
  categoryTotals: Array<{ name: string; total: string; count: number; cpaAttentionFlag: boolean }>;
  ledger: Array<{ date: string; merchant: string; category: string; amount: string; currency: string; receiptCount: number }>;
  reviewItems: Array<{ merchant: string; date: string; amount: string; currency: string; reason: string }>;
}

export function ReportPreview({ businessId }: { businessId: string }) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [report, setReport] = useState<ReportData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadPreview() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/businesses/${businessId}/reports/tax?year=${year}`);
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(body.error ?? "Could not build report");
      return;
    }
    setReport(body);
  }

  return (
    <div>
      <div className="card" style={{ display: "flex", gap: "0.75rem", alignItems: "flex-end" }}>
        <label>
          Tax year
          <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} />
        </label>
        <button type="button" disabled={busy} onClick={loadPreview}>
          Preview report
        </button>
        <a href={`/api/businesses/${businessId}/reports/tax/pdf?year=${year}`}>
          <button type="button">Download PDF</button>
        </a>
      </div>
      {error && <p className="error-text">{error}</p>}
      {report && (
        <div className="card">
          <h2>{report.businessName} — {report.taxYear}</h2>
          <p className="muted">{report.periodStart} to {report.periodEnd}</p>
          <p style={{ fontSize: "1.2rem", fontWeight: 700 }}>Grand total: ${report.grandTotal}</p>

          <h3>Category totals</h3>
          <table className="data-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Total</th>
                <th>Count</th>
              </tr>
            </thead>
            <tbody>
              {report.categoryTotals.map((c) => (
                <tr key={c.name}>
                  <td>{c.name} {c.cpaAttentionFlag && <span className="badge warn">CPA review</span>}</td>
                  <td>${c.total}</td>
                  <td>{c.count}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Itemized ledger ({report.ledger.length} rows)</h3>
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Merchant</th>
                <th>Category</th>
                <th>Amount</th>
                <th>Receipts</th>
              </tr>
            </thead>
            <tbody>
              {report.ledger.slice(0, 50).map((row, i) => (
                <tr key={i}>
                  <td>{row.date}</td>
                  <td>{row.merchant}</td>
                  <td>{row.category}</td>
                  <td>${row.amount} {row.currency}</td>
                  <td>{row.receiptCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {report.ledger.length > 50 && <p className="muted">Showing first 50 of {report.ledger.length} rows — the PDF includes all of them.</p>}

          <h3>Needs review ({report.reviewItems.length})</h3>
          <table className="data-table">
            <thead>
              <tr>
                <th>Merchant</th>
                <th>Date</th>
                <th>Amount</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {report.reviewItems.map((row, i) => (
                <tr key={i}>
                  <td>{row.merchant}</td>
                  <td>{row.date}</td>
                  <td>{row.amount ? `$${row.amount} ${row.currency}` : "unknown"}</td>
                  <td>{row.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
