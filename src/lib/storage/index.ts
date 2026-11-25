import type { StorageAdapter } from "@/lib/storage/types";
import { LocalStorageAdapter } from "@/lib/storage/local";

let cached: StorageAdapter | null = null;

export async function getStorageAdapter(): Promise<StorageAdapter> {
  if (cached) return cached;
  const driver = process.env.STORAGE_DRIVER ?? "local";
  if (driver === "s3") {
    // Lazy import so local/dev/test runs never require AWS SDK credentials.
    const { S3StorageAdapter } = await import("@/lib/storage/s3");
    cached = new S3StorageAdapter();
  } else {
    cached = new LocalStorageAdapter();
  }
  return cached;
}

export type { StorageAdapter } from "@/lib/storage/types";
