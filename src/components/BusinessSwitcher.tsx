"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export interface BusinessOption {
  id: string;
  name: string;
  role: string;
}

export function BusinessSwitcher({ businesses, activeId }: { businesses: BusinessOption[]; activeId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function onChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const businessId = e.target.value;
    setPending(true);
    await fetch("/api/businesses/active", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ businessId }),
    });
    setPending(false);
    router.refresh();
  }

  return (
    <select value={activeId} onChange={onChange} disabled={pending} aria-label="Active business">
      {businesses.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </select>
  );
}
