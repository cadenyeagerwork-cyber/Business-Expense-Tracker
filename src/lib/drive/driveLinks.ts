/**
 * Parses a Google Drive file id out of a pasted share/view link, or
 * accepts a bare file id directly. Used by the MCP write tools so an AI
 * client can hand over "the receipt is at this Drive link" and have it
 * resolved to a concrete file id.
 */

export type DriveLinkValidation =
  | { ok: true; fileId: string }
  | { ok: false; reason: "invalid_host" | "no_file_id" };

/** Pure string parsing — no network call. Validates the link's shape (and,
 * for a URL, its host) without ever confirming the file actually exists or
 * is accessible; that's a separate, deliberate step (or skipped entirely
 * for the unverified attach path — see receiptLinkService.ts). */
export function validateDriveLink(input: string): DriveLinkValidation {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: "no_file_id" };

  // A bare Drive file id: url-safe characters, no scheme, no slashes/spaces.
  if (!trimmed.includes("://") && /^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) {
    return { ok: true, fileId: trimmed };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: "no_file_id" };
  }

  if (url.hostname !== "drive.google.com" && url.hostname !== "docs.google.com") {
    return { ok: false, reason: "invalid_host" };
  }

  // https://drive.google.com/file/d/<id>/view?usp=sharing
  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch) return { ok: true, fileId: fileMatch[1] };

  // https://drive.google.com/open?id=<id>  or  .../uc?id=<id>&...
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return { ok: true, fileId: idParamMatch[1] };

  // https://docs.google.com/document/d/<id>/edit
  // https://docs.google.com/spreadsheets/d/<id>/edit
  const docsMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (docsMatch) return { ok: true, fileId: docsMatch[1] };

  return { ok: false, reason: "no_file_id" };
}

export function extractDriveFileId(input: string): string | null {
  const result = validateDriveLink(input);
  return result.ok ? result.fileId : null;
}

/** The /preview path (not /view) is Google's documented format for
 * embedding a file inline in an iframe — used for the in-app receipt
 * preview modal. It renders using the VIEWER's own Google session, so it
 * works (and needs zero app-side Drive scope) for both verified and
 * unverified-link receipts alike; what the viewer actually sees depends
 * entirely on their own access to that file in Drive. */
export function driveEmbedUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/preview`;
}
