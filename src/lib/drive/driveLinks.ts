/**
 * Parses a Google Drive file id out of a pasted share/view link, or
 * accepts a bare file id directly. Used by the MCP write tools so an AI
 * client can hand over "the receipt is at this Drive link" and have it
 * resolved to a concrete file id.
 */
export function extractDriveFileId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // https://drive.google.com/file/d/<id>/view?usp=sharing
  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch) return fileMatch[1];

  // https://drive.google.com/open?id=<id>  or  ...?id=<id>&...
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return idParamMatch[1];

  // https://docs.google.com/.../d/<id>/edit
  const docsMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (docsMatch) return docsMatch[1];

  // A bare Drive file id: typically 25+ url-safe characters, no slashes/spaces.
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed) && !trimmed.includes("://")) {
    return trimmed;
  }

  return null;
}

export function driveViewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/view`;
}
