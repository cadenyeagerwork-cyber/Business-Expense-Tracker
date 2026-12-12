import { google } from "googleapis";
import type { drive_v3 } from "googleapis";
import { Readable } from "stream";
import { prisma } from "@/lib/prisma";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import type { DriveClient, DriveFileMeta } from "@/lib/drive/types";

// drive.file is the actual Drive access this app needs — see README §3 for
// why it's the narrowest workable scope. userinfo.email is a separate,
// equally minimal, non-sensitive scope (Google doesn't require
// verification review for it) added only so we can label the connection
// with which Google account it is — we never read anything else about it.
export const DRIVE_SCOPES = [
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/userinfo.email",
];

export function getOAuthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      "Google Drive is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI."
    );
  }
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export function getAuthUrl(state: string): string {
  const client = getOAuthClient();
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: DRIVE_SCOPES,
    state,
  });
}

/** Completes the OAuth flow for one business's Drive connection.
 * `connectedByUserId` is recorded only as an audit trail — it has no
 * bearing on which account's tokens get used later. */
export async function handleOAuthCallback(businessId: string, connectedByUserId: string, code: string): Promise<void> {
  const client = getOAuthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.access_token || !tokens.refresh_token) {
    throw new Error("Google did not return a refresh token. Revoke app access and try connecting again.");
  }

  client.setCredentials(tokens);

  // The email label is cosmetic (shown in the Drive settings panel) and
  // depends on a separate scope the consent screen could let the user
  // deselect — never let a failure here block the actual Drive connection.
  let email = "unknown";
  try {
    const oauth2 = google.oauth2({ version: "v2", auth: client });
    const userInfo = await oauth2.userinfo.get();
    email = userInfo.data.email ?? "unknown";
  } catch {
    // fall through with "unknown" — Drive access itself still works
  }

  await prisma.driveConnection.upsert({
    where: { businessId },
    create: {
      businessId,
      connectedByUserId,
      googleAccountEmail: email,
      accessToken: encryptSecret(tokens.access_token),
      refreshToken: encryptSecret(tokens.refresh_token),
      tokenExpiry: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
      scope: tokens.scope ?? DRIVE_SCOPES.join(" "),
    },
    update: {
      connectedByUserId,
      googleAccountEmail: email,
      accessToken: encryptSecret(tokens.access_token),
      refreshToken: encryptSecret(tokens.refresh_token),
      tokenExpiry: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
      scope: tokens.scope ?? DRIVE_SCOPES.join(" "),
    },
  });
}

async function getAuthorizedClientForBusiness(businessId: string) {
  const connection = await prisma.driveConnection.findUnique({ where: { businessId } });
  if (!connection) {
    throw new Error("This business has not connected Google Drive");
  }

  const client = getOAuthClient();
  client.setCredentials({
    access_token: decryptSecret(connection.accessToken),
    refresh_token: decryptSecret(connection.refreshToken),
    expiry_date: connection.tokenExpiry.getTime(),
  });

  client.on("tokens", async (tokens) => {
    if (tokens.access_token) {
      await prisma.driveConnection.update({
        where: { businessId },
        data: {
          accessToken: encryptSecret(tokens.access_token),
          tokenExpiry: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
          ...(tokens.refresh_token ? { refreshToken: encryptSecret(tokens.refresh_token) } : {}),
        },
      });
    }
  });

  return client;
}

/**
 * Returns a currently-valid access token for this business's Drive
 * connection, refreshing it first if it's expired or close to it. Used to
 * hand a short-lived token to the browser for Google Picker — Picker needs
 * a real OAuth access token client-side to grant access to whatever the
 * user selects; it's never persisted beyond that one picker session.
 */
export async function getFreshAccessTokenForBusiness(businessId: string): Promise<string> {
  const client = await getAuthorizedClientForBusiness(businessId);
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("Could not obtain a Drive access token for this business");
  return token;
}

export class GoogleDriveClient implements DriveClient {
  private drive: drive_v3.Drive;

  private constructor(auth: InstanceType<typeof google.auth.OAuth2>) {
    this.drive = google.drive({ version: "v3", auth });
  }

  static async forBusiness(businessId: string): Promise<GoogleDriveClient> {
    const auth = await getAuthorizedClientForBusiness(businessId);
    return new GoogleDriveClient(auth);
  }

  async listFolderFiles(folderId: string): Promise<DriveFileMeta[]> {
    const files: DriveFileMeta[] = [];
    let pageToken: string | undefined;
    do {
      const res = await this.drive.files.list({
        q: `'${folderId}' in parents and trashed = false`,
        fields: "nextPageToken, files(id, name, mimeType, size)",
        pageToken,
        pageSize: 100,
      });
      for (const f of res.data.files ?? []) {
        if (f.id && f.name && f.mimeType) {
          files.push({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size ? Number(f.size) : undefined });
        }
      }
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);
    return files;
  }

  async downloadFile(fileId: string): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
    const meta = await this.drive.files.get({ fileId, fields: "name, mimeType" });
    const res = await this.drive.files.get({ fileId, alt: "media" }, { responseType: "arraybuffer" });
    return {
      buffer: Buffer.from(res.data as ArrayBuffer),
      mimeType: meta.data.mimeType ?? "application/octet-stream",
      name: meta.data.name ?? fileId,
    };
  }

  async uploadFile(folderId: string, name: string, buffer: Buffer, mimeType: string): Promise<{ id: string }> {
    const res = await this.drive.files.create({
      requestBody: { name, parents: [folderId] },
      media: { mimeType, body: Readable.from(buffer) },
      fields: "id",
    });
    if (!res.data.id) throw new Error("Drive did not return a file id after upload");
    return { id: res.data.id };
  }

  async getFolderMetadata(folderId: string): Promise<{ id: string; name: string }> {
    const res = await this.drive.files.get({ fileId: folderId, fields: "id, name, mimeType" });
    if (res.data.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error("The selected item is not a Drive folder");
    }
    return { id: res.data.id ?? folderId, name: res.data.name ?? folderId };
  }

  async getFolderAncestorIds(folderId: string): Promise<string[]> {
    const chain: string[] = [folderId];
    let currentId = folderId;
    for (let i = 0; i < 50; i++) {
      const res = await this.drive.files.get({ fileId: currentId, fields: "parents" });
      const parents = res.data.parents ?? [];
      if (parents.length === 0) break;
      currentId = parents[0];
      chain.push(currentId);
    }
    return chain;
  }

  async createFolder(name: string, parentId?: string): Promise<{ id: string; name: string }> {
    const res = await this.drive.files.create({
      requestBody: {
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: parentId ? [parentId] : undefined,
      },
      fields: "id, name",
    });
    if (!res.data.id) throw new Error("Drive did not return a folder id after creation");
    return { id: res.data.id, name: res.data.name ?? name };
  }
}
