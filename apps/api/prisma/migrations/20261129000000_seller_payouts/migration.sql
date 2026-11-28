-- AlterTable
ALTER TABLE "Payout" ADD COLUMN "refundsFils" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "commissionBackFils" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "reference" TEXT,
ADD COLUMN "approvedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Return" ADD COLUMN "payoutId" TEXT;

-- CreateIndex
CREATE INDEX "Payout_status_idx" ON "Payout"("status");

-- AddForeignKey
ALTER TABLE "Return" ADD CONSTRAINT "Return_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "Payout"("id") ON DELETE SET NULL ON UPDATE CASCADE;
