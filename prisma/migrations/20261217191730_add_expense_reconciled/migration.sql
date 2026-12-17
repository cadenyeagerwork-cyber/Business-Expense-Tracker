-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "reconciled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reconciledAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Expense_businessId_reconciled_idx" ON "Expense"("businessId", "reconciled");
