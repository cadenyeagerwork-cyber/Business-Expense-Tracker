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
  const [copied, setCopied] = useState(false);
  const mcpUrl = typeof window !== "undefined" ? `${window.location.origin}/api/mcp` : "/api/mcp";

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard API unavailable — the field is still selectable/copyable by hand
    }
  }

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
      <div className="card">
        <h3 style={{ marginBottom: "0.5rem" }}>Server URL</h3>
        <p className="muted">
          Paste this into your MCP client&apos;s server/endpoint field, alongside one of the API keys
          below (as an <code>Authorization: Bearer &lt;key&gt;</code> header).
        </p>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <input readOnly value={mcpUrl} style={{ flex: 1, fontFamily: "monospace" }} onFocus={(e) => e.target.select()} />
          <button type="button" className="secondary" onClick={copyUrl}>
            {copied ? "Copied!" : "Copy"}
          </button>
        </div>
      </div>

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
