"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ReceiptLinkButton } from "@/components/ReceiptLinkButton";

export interface CategoryOption {
  id: string;
  name: string;
}

export interface ExpenseFormReceipt {
  id: string;
  originalFilename: string;
}

export interface ExpenseFormInitial {
  id?: string;
  merchant?: string;
  transactionDate?: string | null;
  amount?: string | null;
  currency?: string;
  categoryId?: string | null;
  notes?: string | null;
  receipts?: ExpenseFormReceipt[];
}

export function ExpenseForm({
  businessId,
  categories,
  initial,
}: {
  businessId: string;
  categories: CategoryOption[];
  initial?: ExpenseFormInitial;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    merchant: initial?.merchant ?? "",
    transactionDate: initial?.transactionDate ?? "",
    amount: initial?.amount ?? "",
    currency: initial?.currency ?? "USD",
    categoryId: initial?.categoryId ?? "",
    notes: initial?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [receiptDriveLink, setReceiptDriveLink] = useState("");
  const [receipts, setReceipts] = useState(initial?.receipts ?? []);
  const [attaching, setAttaching] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);

    const payload: Record<string, unknown> = {
      merchant: form.merchant,
      transactionDate: form.transactionDate || null,
      amount: form.amount || null,
      currency: form.currency,
      categoryId: form.categoryId || null,
      notes: form.notes || null,
    };
    if (!initial?.id && receiptDriveLink.trim()) {
      payload.receiptDriveLink = receiptDriveLink.trim();
    }

    const url = initial?.id
      ? `/api/businesses/${businessId}/expenses/${initial.id}`
      : `/api/businesses/${businessId}/expenses`;
    const res = await fetch(url, {
      method: initial?.id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    setPending(false);
    if (!res.ok) {
      setError(body.error ?? "Could not save expense");
      return;
    }
    router.push("/expenses");
    router.refresh();
  }

  async function onAttachReceipt() {
    if (!initial?.id || !receiptDriveLink.trim()) return;
    setAttaching(true);
    setAttachError(null);
    const res = await fetch(`/api/businesses/${businessId}/expenses/${initial.id}/receipt-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driveLink: receiptDriveLink.trim() }),
    });
    const body = await res.json().catch(() => ({}));
    setAttaching(false);
    if (!res.ok) {
      setAttachError(body.error ?? "Could not attach that Drive link");
      return;
    }
    setReceipts((prev) => [...prev, { id: body.receipt.id, originalFilename: body.receipt.originalFilename }]);
    setReceiptDriveLink("");
  }

  async function onDelete() {
    if (!initial?.id) return;
    if (!confirm("Delete this expense?")) return;
    await fetch(`/api/businesses/${businessId}/expenses/${initial.id}`, { method: "DELETE" });
    router.push("/expenses");
    router.refresh();
  }

  return (
    <form className="stacked-form" onSubmit={onSubmit}>
      <label>
        Merchant (who you paid)
        <input required value={form.merchant} onChange={(e) => setForm({ ...form, merchant: e.target.value })} />
      </label>
      <label>
        Transaction date
        <input
          type="date"
          required
          value={form.transactionDate ?? ""}
          onChange={(e) => setForm({ ...form, transactionDate: e.target.value })}
        />
      </label>
      <label>
        Amount (negative for a refund/credit)
        <input
          type="number"
          step="0.01"
          required
          value={form.amount ?? ""}
          onChange={(e) => setForm({ ...form, amount: e.target.value })}
        />
      </label>
      <label>
        Currency
        <input
          value={form.currency}
          maxLength={3}
          onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })}
        />
      </label>
      <label>
        Category
        <select value={form.categoryId ?? ""} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
          <option value="">Uncategorized</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Business purpose / notes
        <textarea value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </label>

      <div className="stacked-form" style={{ marginTop: "0.5rem" }}>
        <label>
          Receipt — Google Drive link
          <input
            type="url"
            placeholder="https://drive.google.com/file/d/..."
            value={receiptDriveLink}
            onChange={(e) => setReceiptDriveLink(e.target.value)}
          />
        </label>
        <p className="muted" style={{ marginTop: "-0.5rem" }}>
          Paste a share link (or bare file id) to a receipt already in Google Drive. If this
          business&rsquo;s Drive connection can&rsquo;t read it &mdash; it has to be a file the
          connection was actually granted, not just any file in the same Drive account &mdash;
          it&rsquo;s attached unverified instead, with no preview-worthy details confirmed. Check{" "}
          <code>get_drive_status</code> (via MCP) or the Drive settings page if this fails.
        </p>
        {initial?.id ? (
          <>
            <button type="button" className="secondary" onClick={onAttachReceipt} disabled={attaching || !receiptDriveLink.trim()}>
              {attaching ? "Attaching..." : "Attach receipt"}
            </button>
            {attachError && <p className="error-text">{attachError}</p>}
            {receipts.length > 0 && (
              <div>
                {receipts.map((r) => (
                  <ReceiptLinkButton key={r.id} businessId={businessId} receiptId={r.id} label={r.originalFilename} />
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="muted" style={{ marginTop: "-0.5rem" }}>
            Attached when you save this expense below.
          </p>
        )}
      </div>

      {error && <p className="error-text">{error}</p>}
      <div style={{ display: "flex", gap: "0.5rem" }}>
        <button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Save expense"}
        </button>
        {initial?.id && (
          <button type="button" className="secondary" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </form>
  );
}
