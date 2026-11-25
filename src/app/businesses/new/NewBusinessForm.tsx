"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function NewBusinessForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const res = await fetch("/api/businesses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const body = await res.json().catch(() => ({}));
    setPending(false);
    if (!res.ok) {
      setError(body.error ?? "Could not create business");
      return;
    }
    await fetch("/api/businesses/active", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ businessId: body.id }),
    });
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <form className="stacked-form" onSubmit={onSubmit}>
      <label>
        Business name
        <input required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {error && <p className="error-text">{error}</p>}
      <button type="submit" disabled={pending}>
        {pending ? "Creating..." : "Create business"}
      </button>
    </form>
  );
}
