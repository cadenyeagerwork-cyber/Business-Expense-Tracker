import { prisma } from "@/lib/prisma";

const TABLES = [
  "McpApiKey",
  "RestoreJob",
  "BackupFile",
  "BackupSnapshot",
  "DriveFolderMapping",
  "DriveConnection",
  "ImportItem",
  "ImportBatch",
  "Receipt",
  "Expense",
  "MerchantCategoryRule",
  "Category",
  "Membership",
  "Business",
  "User",
];

export async function resetDb(): Promise<void> {
  const quoted = TABLES.map((t) => `"${t}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${quoted} CASCADE;`);
}
