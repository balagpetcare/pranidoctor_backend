-- Order requests for the প্রাণী ডাক্তার products. Additive, idempotent.
CREATE TABLE IF NOT EXISTS "PdProductOrder" (
  "id" TEXT NOT NULL,
  "orderNo" VARCHAR(32) NOT NULL,
  "userId" TEXT NOT NULL,
  "customerProfileId" TEXT,
  "productCode" VARCHAR(64) NOT NULL,
  "productNameBn" VARCHAR(200) NOT NULL,
  "packKg" DECIMAL(8,2) NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unitPriceTk" DECIMAL(10,2) NOT NULL,
  "totalTk" DECIMAL(12,2) NOT NULL,
  "contactName" VARCHAR(120) NOT NULL,
  "contactPhone" VARCHAR(32) NOT NULL,
  "address" VARCHAR(400) NOT NULL,
  "note" VARCHAR(500),
  "status" VARCHAR(16) NOT NULL DEFAULT 'NEW',
  "adminNote" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PdProductOrder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PdProductOrder_orderNo_key" ON "PdProductOrder"("orderNo");
CREATE INDEX IF NOT EXISTS "PdProductOrder_status_createdAt_idx" ON "PdProductOrder"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "PdProductOrder_userId_createdAt_idx" ON "PdProductOrder"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "PdProductOrder_productCode_idx" ON "PdProductOrder"("productCode");
