-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'UPI';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "cardBrand" TEXT,
ADD COLUMN "cardLast4" TEXT,
ADD COLUMN "failureReason" TEXT;
