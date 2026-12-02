/**
 * Controls whether Drive-sourced receipts (inbox imports, and MCP-attached
 * links) get a permanent copy written to object storage, or stay
 * reference-only (bytes are read from Drive when needed — OCR at ingest
 * time, re-download at backup time — but never persisted in our own
 * storage).
 *
 * - "reference" (default): no S3/R2 setup required. Viewing a receipt
 *   opens the Drive file directly, so it depends on the viewer having
 *   Drive access to it and on the file staying put in Drive.
 * - "copy": the original behavior — every receipt gets its own private,
 *   access-controlled copy via the configured STORAGE_DRIVER. Switch to
 *   this (and configure STORAGE_DRIVER=s3) at any time; no code changes
 *   needed, and existing reference-only receipts keep working as links.
 *
 * Direct uploads (phone/desktop) always use object storage regardless of
 * this setting — there is no Drive copy to reference for those.
 */
export function isDriveReferenceMode(): boolean {
  return (process.env.DRIVE_RECEIPT_MODE ?? "reference").toLowerCase() !== "copy";
}
