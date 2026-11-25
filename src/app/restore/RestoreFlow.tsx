"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface Preview {
  restoreJobId: string;
  businessName: string;
  snapshotCreatedAt: string;
  expenseCount: number;
  postedCount: number;
  pendingReviewCount: number;
  receiptCount: number;
  categoryCount: number;
}

export function RestoreFlow() {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function onFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    setPreview(null);
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/restore/preview", { method: "POST", body: fd });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(body.error ?? "Could not validate snapshot");
      return;
    }
    setPreview(body);
  }

  async function onConfirm() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/restore/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ restoreJobId: preview.restoreJobId }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(body.error ?? "Restore failed");
      return;
    }
    setDone(body.job.targetBusinessId);
  }

  if (done) {
    return (
      <div className="card">
        <p>Restore completed into a new business workspace.</p>
        <button type="button" onClick={() => router.push("/dashboard")}>
          Go to dashboard
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="card">
        <label>
          Snapshot ZIP (downloaded from your Drive backup folder)
          <input type="file" accept=".zip" onChange={onFileSelected} disabled={busy} />
        </label>
      </div>
      {error && <p className="error-text">{error}</p>}
      {preview && (
        <div className="card">
          <h3>Preview: {preview.businessName}</h3>
          <p className="muted">Snapshot created {preview.snapshotCreatedAt}</p>
          <ul>
            <li>{preview.expenseCount} total expenses ({preview.postedCount} posted, {preview.pendingReviewCount} pending review)</li>
            <li>{preview.receiptCount} receipt files</li>
            <li>{preview.categoryCount} categories</li>
          </ul>
          <p>This will create a brand-new business workspace. Nothing in your current businesses is affected.</p>
          <button type="button" disabled={busy} onClick={onConfirm}>
            {busy ? "Restoring..." : "Confirm restore"}
          </button>
        </div>
      )}
    </div>
  );
}
