import { getDriveClientForBusiness } from "@/lib/drive/factory";

/** Re-downloads a single file by id using this business's own Drive
 * connection, used by retryImportItem(). */
export async function fetchDriveFileContent(
  businessId: string,
  driveFileId: string
): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
  const client = await getDriveClientForBusiness(businessId);
  return client.downloadFile(driveFileId);
}
