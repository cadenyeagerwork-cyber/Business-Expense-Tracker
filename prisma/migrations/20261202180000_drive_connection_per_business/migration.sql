-- DropForeignKey
ALTER TABLE "DriveConnection" DROP CONSTRAINT "DriveConnection_userId_fkey";

-- DropIndex
DROP INDEX "DriveConnection_userId_key";

-- AlterTable: add the new columns nullable first so this doesn't fail if a
-- connection row already exists from before this migration (businessId
-- can't be populated yet at this point).
ALTER TABLE "DriveConnection"
ADD COLUMN     "businessId" TEXT,
ADD COLUMN     "connectedByUserId" TEXT;

-- Backfill: an existing connection's businessId is whatever business that
-- same user had already set up a Drive folder mapping for (the old model
-- only worked at all if exactly one such business existed per user).
UPDATE "DriveConnection" dc
SET "businessId" = dfm."businessId",
    "connectedByUserId" = dc."userId"
FROM "DriveFolderMapping" dfm
WHERE dfm."driveConnectionUserId" = dc."userId";

-- Any connection that couldn't be backfilled (no folder mapping ever
-- configured with it) is functionally useless under the old model too —
-- drop it rather than leave an orphaned row; reconnecting is a few clicks.
DELETE FROM "DriveConnection" WHERE "businessId" IS NULL;

-- AlterTable: drop the old column and enforce NOT NULL now that every
-- remaining row has a businessId.
ALTER TABLE "DriveConnection"
DROP COLUMN "userId",
ALTER COLUMN "businessId" SET NOT NULL;

-- AlterTable
ALTER TABLE "DriveFolderMapping" DROP COLUMN "driveConnectionUserId";

-- CreateIndex
CREATE UNIQUE INDEX "DriveConnection_businessId_key" ON "DriveConnection"("businessId");

-- AddForeignKey
ALTER TABLE "DriveConnection" ADD CONSTRAINT "DriveConnection_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriveConnection" ADD CONSTRAINT "DriveConnection_connectedByUserId_fkey" FOREIGN KEY ("connectedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
