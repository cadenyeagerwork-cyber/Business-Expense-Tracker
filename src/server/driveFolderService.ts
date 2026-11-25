import type { DriveFolderKind } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";
import { getDriveClientForUser } from "@/lib/drive/factory";

function opposite(kind: DriveFolderKind): DriveFolderKind {
  return kind === "INBOX" ? "BACKUP" : "INBOX";
}

/**
 * Maps an inbox or backup Drive folder to a business, after verifying:
 *  1. the folder actually exists and is accessible to this user's connection
 *  2. it does not equal, contain, or sit inside the business's OTHER
 *     configured folder (inbox vs backup must never overlap, so a backup
 *     write is never picked up by receipt import and vice versa).
 */
export async function setFolderMapping(
  businessId: string,
  userId: string,
  kind: DriveFolderKind,
  folderId: string
) {
  const client = await getDriveClientForUser(userId);
  const meta = await client.getFolderMetadata(folderId);
  const ancestorsOfNew = await client.getFolderAncestorIds(folderId);

  const other = await prisma.driveFolderMapping.findUnique({
    where: { businessId_kind: { businessId, kind: opposite(kind) } },
  });

  if (other) {
    const ancestorsOfOther = await client.getFolderAncestorIds(other.driveFolderId);
    const overlaps =
      ancestorsOfNew.includes(other.driveFolderId) || ancestorsOfOther.includes(folderId);
    if (overlaps) {
      throw new HttpError(
        409,
        `This folder is the same as, or nested with, this business's ${opposite(kind).toLowerCase()} folder. Choose a separate, non-overlapping folder.`
      );
    }
  }

  return prisma.driveFolderMapping.upsert({
    where: { businessId_kind: { businessId, kind } },
    create: { businessId, kind, driveFolderId: folderId, driveFolderName: meta.name, driveConnectionUserId: userId },
    update: { driveFolderId: folderId, driveFolderName: meta.name, driveConnectionUserId: userId },
  });
}

export async function getFolderMappings(businessId: string) {
  return prisma.driveFolderMapping.findMany({ where: { businessId } });
}

/** Creates a fresh "<business name> Backups" folder under the user's Drive
 * root (or a given parent) and maps it as the business's backup
 * destination. Convenience used by the backup setup UI. */
export async function createAndMapBackupFolder(businessId: string, userId: string, businessName: string) {
  const client = await getDriveClientForUser(userId);
  const folder = await client.createFolder(`${businessName} — Expense Backups`);
  return setFolderMapping(businessId, userId, "BACKUP", folder.id);
}
