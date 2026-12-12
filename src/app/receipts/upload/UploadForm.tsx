"use client";

import { useState } from "react";

interface UploadResultItem {
  filename: string;
  status: string;
  reviewReason?: string | null;
  failureReason?: string | null;
  reason?: string;
}

export function UploadForm({ businessId }: { businessId: string }) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{
    summary: { added: number; skippedDuplicate: number; needsReview: number; failed: number };
    results: UploadResultItem[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const input = form.elements.namedItem("files") as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;

    const fd = new FormData();
    for (const file of Array.from(input.files)) fd.append("files", file);

    setPending(true);
    setError(null);
    const res = await fetch(`/api/businesses/${businessId}/receipts/upload`, { method: "POST", body: fd });
    const body = await res.json().catch(() => ({}));
    setPending(false);
    if (!res.ok) {
      setError(body.error ?? "Upload failed");
      return;
    }
    setResult(body);
    form.reset();
  }

  return (
    <div>
      <form onSubmit={onSubmit} className="card" style={{ display: "flex", gap: "1rem", alignItems: "center" }}>
        <input type="file" name="files" accept=".pdf,.jpg,.jpeg,.png" multiple capture="environment" />
        <button type="submit" disabled={pending}>
          {pending ? "Uploading..." : "Upload receipts"}
        </button>
      </form>
      {error && <p className="error-text">{error}</p>}
      {result && (
        <div className="card">
          <h3>Results</h3>
          <div className="stat-row">
            <span className="badge ok">Added: {result.summary.added}</span>
            <span className="badge">Skipped (duplicate): {result.summary.skippedDuplicate}</span>
            <span className="badge warn">Needs review: {result.summary.needsReview}</span>
            <span className="badge err">Failed: {result.summary.failed}</span>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>File</th>
                <th>Status</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {result.results.map((r, i) => (
                <tr key={i}>
                  <td>{r.filename}</td>
                  <td>{r.status}</td>
                  <td>{r.reviewReason ?? r.failureReason ?? r.reason ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
