import type { DriveClient } from "@/lib/drive/types";

type DriveClientFactory = (businessId: string) => Promise<DriveClient>;

let testOverride: DriveClientFactory | null = null;

/** Test-only hook: inject a FakeDriveClient-backed factory instead of the
 * real Google implementation. Never call this outside of tests. */
export function __setDriveClientFactoryForTests(factory: DriveClientFactory | null) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("__setDriveClientFactoryForTests cannot be used in production");
  }
  testOverride = factory;
}

export async function getDriveClientForBusiness(businessId: string): Promise<DriveClient> {
  if (testOverride) return testOverride(businessId);
  const { GoogleDriveClient } = await import("@/lib/drive/googleDriveClient");
  return GoogleDriveClient.forBusiness(businessId);
}
