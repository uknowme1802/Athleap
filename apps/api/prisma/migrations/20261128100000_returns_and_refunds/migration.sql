-- AlterTable
ALTER TABLE "public"."Refund" ADD COLUMN     "completedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "public"."Return" ADD COLUMN     "decisionNote" TEXT,
ADD COLUMN     "inspectionNote" TEXT,
ADD COLUMN     "receivedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "public"."ReturnItem" ADD COLUMN     "acceptedQuantity" INTEGER,
ADD COLUMN     "restock" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Return_userId_createdAt_idx" ON "public"."Return"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Return_status_idx" ON "public"."Return"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnItem_returnId_orderItemId_key" ON "public"."ReturnItem"("returnId", "orderItemId");

