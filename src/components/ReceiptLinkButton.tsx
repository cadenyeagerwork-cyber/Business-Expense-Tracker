"use client";

import { useState } from "react";

export function ReceiptLinkButton({
  businessId,
  receiptId,
  label,
}: {
  businessId: string;
  receiptId: string;
  label: string;
}) {
  const [loading, setLoading] = useState(false);

  async function openReceipt() {
    setLoading(true);
    try {
      const res = await fetch(`/api/businesses/${businessId}/receipts/${receiptId}/download`);
      const body = await res.json();
      if (res.ok && body.url) {
        window.open(body.url, "_blank");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <button type="button" className="secondary" onClick={openReceipt} disabled={loading} style={{ marginRight: 4 }}>
      {loading ? "..." : label}
    </button>
  );
}
