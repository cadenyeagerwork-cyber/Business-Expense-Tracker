-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "reconciledSessionId" TEXT;

-- CreateTable
CREATE TABLE "ReconciliationSession" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReconciliationSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReconciliationSession_businessId_createdAt_idx" ON "ReconciliationSession"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "Expense_reconciledSessionId_idx" ON "Expense"("reconciledSessionId");

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_reconciledSessionId_fkey" FOREIGN KEY ("reconciledSessionId") REFERENCES "ReconciliationSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationSession" ADD CONSTRAINT "ReconciliationSession_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationSession" ADD CONSTRAINT "ReconciliationSession_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
