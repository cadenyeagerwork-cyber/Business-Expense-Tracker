"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function AddCategoryForm({ businessId }: { businessId: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const res = await fetch(`/api/businesses/${businessId}/categories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const body = await res.json().catch(() => ({}));
    setPending(false);
    if (!res.ok) {
      setError(body.error ?? "Could not add category");
      return;
    }
    setName("");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} style={{ display: "flex", gap: "0.5rem" }}>
      <input placeholder="Custom category name" value={name} onChange={(e) => setName(e.target.value)} />
      <button type="submit" disabled={pending || !name}>
        Add category
      </button>
      {error && <span className="error-text">{error}</span>}
    </form>
  );
}
