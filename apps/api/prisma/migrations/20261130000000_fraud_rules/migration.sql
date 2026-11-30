-- CreateEnum
CREATE TYPE "RiskStatus" AS ENUM ('CLEAR', 'REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "BlockKind" AS ENUM ('PHONE', 'ADDRESS');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN "riskStatus" "RiskStatus" NOT NULL DEFAULT 'CLEAR',
ADD COLUMN "riskReasons" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "BlockListEntry" (
    "id" TEXT NOT NULL,
    "kind" "BlockKind" NOT NULL,
    "value" TEXT NOT NULL,
    "reason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlockListEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BlockListEntry_kind_value_key" ON "BlockListEntry"("kind", "value");

-- CreateIndex
CREATE INDEX "Order_riskStatus_idx" ON "Order"("riskStatus");
