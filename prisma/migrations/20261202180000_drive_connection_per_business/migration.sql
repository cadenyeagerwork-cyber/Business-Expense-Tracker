-- DropForeignKey
ALTER TABLE "DriveConnection" DROP CONSTRAINT "DriveConnection_userId_fkey";

-- DropIndex
DROP INDEX "DriveConnection_userId_key";

-- AlterTable
ALTER TABLE "DriveConnection" DROP COLUMN "userId",
ADD COLUMN     "businessId" TEXT NOT NULL,
ADD COLUMN     "connectedByUserId" TEXT;

-- AlterTable
ALTER TABLE "DriveFolderMapping" DROP COLUMN "driveConnectionUserId";

-- CreateIndex
CREATE UNIQUE INDEX "DriveConnection_businessId_key" ON "DriveConnection"("businessId");

-- AddForeignKey
ALTER TABLE "DriveConnection" ADD CONSTRAINT "DriveConnection_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DriveConnection" ADD CONSTRAINT "DriveConnection_connectedByUserId_fkey" FOREIGN KEY ("connectedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

