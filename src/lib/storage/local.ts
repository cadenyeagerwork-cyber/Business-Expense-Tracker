import fs from "fs/promises";
import path from "path";
import { hmacSign, timingSafeEqual } from "@/lib/crypto";
import type { StorageAdapter, SignedUrlOptions } from "@/lib/storage/types";

function baseDir(): string {
  return path.resolve(/* turbopackIgnore: true */ process.cwd(), process.env.LOCAL_STORAGE_DIR ?? ".data/receipts");
}

function resolveKeyPath(key: string): string {
  const base = baseDir();
  const resolved = path.resolve(/* turbopackIgnore: true */ base, key);
  if (!resolved.startsWith(base + path.sep) && resolved !== base) {
    throw new Error("Invalid storage key");
  }
  return resolved;
}

function signingSecret(): string {
  const secret = process.env.LOCAL_STORAGE_SIGNING_SECRET;
  if (!secret) throw new Error("LOCAL_STORAGE_SIGNING_SECRET must be set");
  return secret;
}

export class LocalStorageAdapter implements StorageAdapter {
  // contentType is unused on disk — the local adapter stores raw bytes only;
  // S3StorageAdapter uses it when writing the object's Content-Type.
  async putObject(key: string, data: Buffer, contentType: string): Promise<void> {
    void contentType;
    const filePath = resolveKeyPath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, data);
  }

  async getObject(key: string): Promise<Buffer> {
    return fs.readFile(resolveKeyPath(key));
  }

  async deleteObject(key: string): Promise<void> {
    await fs.rm(resolveKeyPath(key), { force: true });
  }

  async getSignedDownloadUrl(key: string, opts: SignedUrlOptions): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + opts.expiresInSeconds;
    const token = signLocalFileToken(key, expires);
    const params = new URLSearchParams({ key, expires: String(expires), sig: token });
    if (opts.filename) params.set("filename", opts.filename);
    return `/api/files/download?${params.toString()}`;
  }
}

export function signLocalFileToken(key: string, expiresEpochSeconds: number): string {
  return hmacSign(`${key}.${expiresEpochSeconds}`, signingSecret());
}

export function verifyLocalFileToken(key: string, expiresEpochSeconds: number, sig: string): boolean {
  if (Date.now() / 1000 > expiresEpochSeconds) return false;
  const expected = signLocalFileToken(key, expiresEpochSeconds);
  return timingSafeEqual(expected, sig);
}
