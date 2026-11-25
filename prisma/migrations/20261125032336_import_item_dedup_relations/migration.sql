-- AlterEnum
ALTER TYPE "ReviewReason" ADD VALUE 'MISSING_MERCHANT';

-- DropIndex
DROP INDEX "ImportItem_expenseId_key";

-- DropIndex
DROP INDEX "ImportItem_receiptId_key";
