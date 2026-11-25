import { prisma } from "@/lib/prisma";
import { getDriveClientForUser } from "@/lib/drive/factory";

/** Resolves the Drive connection configured for a business's inbox and
 * re-downloads a single file by id, used by retryImportItem(). */
export async function fetchDriveFileContent(
  businessId: string,
  driveFileId: string
): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
  const mapping = await prisma.driveFolderMapping.findUnique({
    where: { businessId_kind: { businessId, kind: "INBOX" } },
  });
  if (!mapping) throw new Error("No Drive inbox is configured for this business");

  const client = await getDriveClientForUser(mapping.driveConnectionUserId);
  return client.downloadFile(driveFileId);
}
