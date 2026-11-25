export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
}

/**
 * Narrow interface over the subset of Google Drive operations the app
 * needs. The real implementation (GoogleDriveClient) wraps googleapis with
 * a user's OAuth tokens; tests use an in-memory FakeDriveClient so the
 * import/backup/restore flows can be fully exercised without live Google
 * credentials.
 */
export interface DriveClient {
  listFolderFiles(folderId: string): Promise<DriveFileMeta[]>;
  downloadFile(fileId: string): Promise<{ buffer: Buffer; mimeType: string; name: string }>;
  uploadFile(
    folderId: string,
    name: string,
    buffer: Buffer,
    mimeType: string
  ): Promise<{ id: string }>;
  getFolderMetadata(folderId: string): Promise<{ id: string; name: string }>;
  /** [folderId, parentId, grandparentId, ...] up to Drive's root. */
  getFolderAncestorIds(folderId: string): Promise<string[]>;
  createFolder(name: string, parentId?: string): Promise<{ id: string; name: string }>;
}
