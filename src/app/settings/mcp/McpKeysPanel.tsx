"use client";

import { useEffect, useState, useCallback } from "react";

interface Key {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export function McpKeysPanel() {
  const [keys, setKeys] = useState<Key[]>([]);
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/mcp/keys");
    const body = await res.json();
    setKeys(body.keys ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- simple data fetch on mount
    refresh();
  }, [refresh]);

  async function createKey(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/mcp/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const body = await res.json();
    if (res.ok) {
      setNewKey(body.apiKey);
      setName("");
      refresh();
    }
  }

  async function revoke(id: string) {
    await fetch(`/api/mcp/keys/${id}`, { method: "DELETE" });
    refresh();
  }

  return (
    <div>
      <form onSubmit={createKey} className="card" style={{ display: "flex", gap: "0.5rem" }}>
        <input placeholder="Key name (e.g. Claude Desktop)" value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit" disabled={!name}>
          Create MCP API key
        </button>
      </form>
      {newKey && (
        <div className="card">
          <p>
            <strong>Copy this key now — it will not be shown again:</strong>
          </p>
          <code style={{ wordBreak: "break-all" }}>{newKey}</code>
        </div>
      )}
      <table className="data-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Created</th>
            <th>Last used</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k.id}>
              <td>{k.name}</td>
              <td>{k.createdAt}</td>
              <td>{k.lastUsedAt ?? "never"}</td>
              <td>{k.revokedAt ? "Revoked" : "Active"}</td>
              <td>
                {!k.revokedAt && (
                  <button type="button" className="secondary" onClick={() => revoke(k.id)}>
                    Revoke
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
