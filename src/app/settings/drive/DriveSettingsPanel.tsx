"use client";

import { useEffect, useState, useCallback } from "react";
import { pickDriveFolder } from "@/lib/googlePicker";

interface DriveStatus {
  driveConfigured: boolean;
  connected: boolean;
  googleAccountEmail: string | null;
}

interface FolderMapping {
  kind: "INBOX" | "BACKUP";
  driveFolderId: string;
  driveFolderName: string;
}

interface BackupSnapshot {
  id: string;
  status: string;
  trigger: string;
  driveFolderName: string | null;
  startedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
}

export function DriveSettingsPanel({ businessId }: { businessId: string }) {
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [mappings, setMappings] = useState<FolderMapping[]>([]);
  const [backups, setBackups] = useState<{ snapshots: BackupSnapshot[]; lastSuccessful: BackupSnapshot | null; lastFailed: BackupSnapshot | null } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pickerApiKey = process.env.NEXT_PUBLIC_GOOGLE_PICKER_API_KEY;

  const refresh = useCallback(async () => {
    const [s, m, b] = await Promise.all([
      fetch(`/api/businesses/${businessId}/drive/status`).then((r) => r.json()),
      fetch(`/api/businesses/${businessId}/drive/folders`).then((r) => r.json()),
      fetch(`/api/businesses/${businessId}/backups`).then((r) => r.json()),
    ]);
    setStatus(s);
    setMappings(m.mappings ?? []);
    setBackups(b);
  }, [businessId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- simple data fetch on mount
    refresh();
  }, [refresh]);

  async function saveFolder(kind: "INBOX" | "BACKUP", folderId: string) {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/businesses/${businessId}/drive/folders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, folderId }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    setMessage(res.ok ? `${kind} folder saved: ${body.mapping?.driveFolderName}` : body.error);
    if (res.ok) refresh();
  }

  async function chooseFolder(kind: "INBOX" | "BACKUP") {
    if (!pickerApiKey) {
      setMessage("NEXT_PUBLIC_GOOGLE_PICKER_API_KEY is not configured on this deployment. See the README.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const tokenRes = await fetch(`/api/businesses/${businessId}/drive/picker-token`);
      const tokenBody = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok) {
        setMessage(tokenBody.error ?? "Could not get a Drive access token");
        return;
      }
      const picked = await pickDriveFolder(tokenBody.accessToken, pickerApiKey);
      if (!picked) return; // user closed the picker
      await saveFolder(kind, picked.id);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not open the Drive folder picker");
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/businesses/${businessId}/drive/import`, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    setMessage(
      res.ok
        ? `Import run: added ${body.counts?.added ?? 0}, skipped duplicates ${body.counts?.skippedDuplicate ?? 0}, needs review ${body.counts?.needsReview ?? 0}, failed ${body.counts?.failed ?? 0}, already imported ${body.alreadyImported ?? 0}`
        : body.error
    );
  }

  async function runBackup() {
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/businesses/${businessId}/backups/run`, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error);
    } else {
      const skipped = body.snapshot?.skippedReceiptCount ?? 0;
      setMessage(
        skipped > 0
          ? `Backup completed, but ${skipped} receipt file(s) could not be included — they're unverified Drive links with no fetchable copy. Their expense data is still backed up.`
          : "Backup completed successfully."
      );
      refresh();
    }
  }

  async function disconnect() {
    if (!confirm("Disconnect this business's Google Drive account? Its inbox and backup folder settings will be cleared too.")) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/businesses/${businessId}/drive/connection`, { method: "DELETE" });
    setBusy(false);
    setMessage(res.ok ? "Disconnected." : "Could not disconnect.");
    if (res.ok) refresh();
  }

  if (!status) return <p className="muted">Loading...</p>;

  return (
    <div>
      <div className="card">
        <h2>Google Drive connection</h2>
        <p className="muted">
          Each business connects its own Drive account — a different business can use a
          completely different Google account if you want.
        </p>
        {!status.driveConfigured && (
          <p className="error-text">
            Google OAuth is not configured on this server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). See the README.
          </p>
        )}
        {status.driveConfigured && !status.connected && (
          <a href={`/api/drive/oauth/start?businessId=${businessId}`}>
            <button type="button">Connect Google Drive</button>
          </a>
        )}
        {status.connected && (
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <p>Connected as {status.googleAccountEmail}</p>
            <button type="button" className="secondary" disabled={busy} onClick={disconnect}>
              Disconnect
            </button>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Receipt inbox folder</h2>
        <p className="muted">
          Files Claude/you drop into this Drive folder are imported the same way a direct upload is. Pick an
          existing folder below — that&apos;s what actually grants this app access to it (and everything later added
          to it); pasting a folder ID directly does not work, by design (drive.file scope) — see README for details.
        </p>
        {mappings.find((m) => m.kind === "INBOX") && <p>Current: {mappings.find((m) => m.kind === "INBOX")?.driveFolderName}</p>}
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button type="button" disabled={busy || !status.connected} onClick={() => chooseFolder("INBOX")}>
            Choose folder from Drive
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={runImport}>
            Import now
          </button>
        </div>
      </div>

      <div className="card">
        <h2>Backup destination folder</h2>
        <p className="muted">
          A separate folder from the inbox — backups are never read as import sources. Create a new folder in Drive
          first if you don&apos;t already have one for this, then pick it below.
        </p>
        {mappings.find((m) => m.kind === "BACKUP") && <p>Current: {mappings.find((m) => m.kind === "BACKUP")?.driveFolderName}</p>}
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button type="button" disabled={busy || !status.connected} onClick={() => chooseFolder("BACKUP")}>
            Choose folder from Drive
          </button>
          <button type="button" disabled={busy} onClick={runBackup}>
            Back up now
          </button>
        </div>
      </div>

      {message && <p className="card">{message}</p>}

      <div className="card">
        <h2>Backup history</h2>
        <p>
          Last successful: {backups?.lastSuccessful ? `${backups.lastSuccessful.startedAt} (${backups.lastSuccessful.driveFolderName})` : "none yet"}
        </p>
        <p>Last failed: {backups?.lastFailed ? `${backups.lastFailed.startedAt} — ${backups.lastFailed.errorMessage}` : "none"}</p>
        <table className="data-table">
          <thead>
            <tr>
              <th>Started</th>
              <th>Trigger</th>
              <th>Status</th>
              <th>Drive folder</th>
            </tr>
          </thead>
          <tbody>
            {backups?.snapshots.map((s) => (
              <tr key={s.id}>
                <td>{s.startedAt}</td>
                <td>{s.trigger}</td>
                <td>{s.status}</td>
                <td>{s.driveFolderName ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
