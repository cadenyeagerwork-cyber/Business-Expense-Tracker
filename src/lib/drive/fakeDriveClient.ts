import type { DriveClient, DriveFileMeta } from "@/lib/drive/types";

interface FakeFolder {
  id: string;
  name: string;
  parentId?: string;
}

interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  parentId: string;
  buffer: Buffer;
}

/**
 * In-memory stand-in for Google Drive, used in tests so the import/backup/
 * restore flows can be exercised deterministically without live Google
 * credentials. Shared folder/file maps let a test simulate two businesses
 * with separate inbox/backup folders under one fake "Drive account".
 */
export class FakeDriveClient implements DriveClient {
  private folders = new Map<string, FakeFolder>();
  private files = new Map<string, FakeFile>();
  private nextId = 1;

  private genId(prefix: string): string {
    return `${prefix}_${this.nextId++}`;
  }

  seedFolder(name: string, parentId?: string): string {
    const id = this.genId("folder");
    this.folders.set(id, { id, name, parentId });
    return id;
  }

  seedFile(folderId: string, name: string, mimeType: string, buffer: Buffer): string {
    const id = this.genId("file");
    this.files.set(id, { id, name, mimeType, parentId: folderId, buffer });
    return id;
  }

  async listFolderFiles(folderId: string): Promise<DriveFileMeta[]> {
    return Array.from(this.files.values())
      .filter((f) => f.parentId === folderId)
      .map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.buffer.byteLength }));
  }

  async downloadFile(fileId: string): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
    const file = this.files.get(fileId);
    if (!file) throw new Error(`Fake Drive file not found: ${fileId}`);
    return { buffer: file.buffer, mimeType: file.mimeType, name: file.name };
  }

  async uploadFile(folderId: string, name: string, buffer: Buffer, mimeType: string): Promise<{ id: string }> {
    if (!this.folders.has(folderId)) throw new Error(`Fake Drive folder not found: ${folderId}`);
    const id = this.genId("file");
    this.files.set(id, { id, name, mimeType, parentId: folderId, buffer });
    return { id };
  }

  async getFolderMetadata(folderId: string): Promise<{ id: string; name: string }> {
    const folder = this.folders.get(folderId);
    if (!folder) throw new Error(`Fake Drive folder not found: ${folderId}`);
    return { id: folder.id, name: folder.name };
  }

  async getFolderAncestorIds(folderId: string): Promise<string[]> {
    const chain: string[] = [];
    let current: string | undefined = folderId;
    while (current) {
      chain.push(current);
      current = this.folders.get(current)?.parentId;
    }
    return chain;
  }

  async createFolder(name: string, parentId?: string): Promise<{ id: string; name: string }> {
    const id = this.genId("folder");
    this.folders.set(id, { id, name, parentId });
    return { id, name };
  }

  /** Test-only convenience: zips a folder's full contents (recursively),
   * exactly as Google Drive's "download folder" produces a ZIP whose
   * structure mirrors Drive's real folders — used so restore tests exercise
   * the actual downloaded-ZIP shape rather than a hand-built one. */
  async zipFolder(folderId: string): Promise<Buffer> {
    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    await this.addFolderToZip(zip, folderId, "");
    return zip.generateAsync({ type: "nodebuffer" });
  }

  private async addFolderToZip(zip: InstanceType<typeof import("jszip")>, folderId: string, prefix: string) {
    const files = await this.listFolderFiles(folderId);
    for (const f of files) {
      const { buffer } = await this.downloadFile(f.id);
      zip.file(prefix + f.name, buffer);
    }
    const subfolders = Array.from(this.folders.values()).filter((fo) => fo.parentId === folderId);
    for (const sub of subfolders) {
      await this.addFolderToZip(zip, sub.id, `${prefix}${sub.name}/`);
    }
  }
}
