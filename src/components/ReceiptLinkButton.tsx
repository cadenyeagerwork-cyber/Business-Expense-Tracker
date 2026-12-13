"use client";

import { useState } from "react";
import { ReceiptPreviewModal } from "@/components/ReceiptPreviewModal";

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
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  async function openReceipt() {
    setLoading(true);
    try {
      const res = await fetch(`/api/businesses/${businessId}/receipts/${receiptId}/download`);
      const body = await res.json();
      if (res.ok && body.url) {
        setPreviewUrl(body.url);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button type="button" className="secondary" onClick={openReceipt} disabled={loading} style={{ marginRight: 4 }}>
        {loading ? "..." : label}
      </button>
      {previewUrl && (
        <ReceiptPreviewModal url={previewUrl} filename={label} onClose={() => setPreviewUrl(null)} />
      )}
    </>
  );
}
