-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('INVOICE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "InvoiceScope" AS ENUM ('GOODS', 'SERVICES');

-- AlterTable
ALTER TABLE "Seller" ADD COLUMN     "address" TEXT;

-- CreateTable
CREATE TABLE "TaxInvoice" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "kind" "InvoiceKind" NOT NULL,
    "scope" "InvoiceScope" NOT NULL,
    "orderId" TEXT NOT NULL,
    "subOrderId" TEXT,
    "serviceOrderId" TEXT,
    "refundId" TEXT,
    "parentId" TEXT,
    "taxable" BOOLEAN NOT NULL,
    "supplierName" TEXT NOT NULL,
    "supplierTrn" TEXT,
    "supplierAddress" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "customerAddress" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "netFils" INTEGER NOT NULL,
    "vatFils" INTEGER NOT NULL,
    "grossFils" INTEGER NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaxInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceCounter" (
    "key" TEXT NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "InvoiceCounter_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "TaxInvoice_number_key" ON "TaxInvoice"("number");

-- CreateIndex
CREATE UNIQUE INDEX "TaxInvoice_subOrderId_key" ON "TaxInvoice"("subOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "TaxInvoice_serviceOrderId_key" ON "TaxInvoice"("serviceOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "TaxInvoice_refundId_key" ON "TaxInvoice"("refundId");

-- CreateIndex
CREATE INDEX "TaxInvoice_orderId_idx" ON "TaxInvoice"("orderId");

-- CreateIndex
CREATE INDEX "TaxInvoice_issuedAt_idx" ON "TaxInvoice"("issuedAt");

-- AddForeignKey
ALTER TABLE "TaxInvoice" ADD CONSTRAINT "TaxInvoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaxInvoice" ADD CONSTRAINT "TaxInvoice_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "TaxInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

