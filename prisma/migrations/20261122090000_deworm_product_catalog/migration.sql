-- Deworming product catalog (enterprise): reproductive safety, use categories, form/strength, label photos,
-- sellable packs and a price history. All additions are fail-safe: policies default to UNKNOWN (blocks).
-- Idempotent so a partial earlier attempt can be re-run.
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'ADMIN_DEWORM_LABEL';

ALTER TABLE "DewormProduct"
  ADD COLUMN IF NOT EXISTS "pregnancyPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS "lactationPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS "reproNoteBn" TEXT,
  ADD COLUMN IF NOT EXISTS "useCategories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "parasiteClasses" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "dosageForm" VARCHAR(24),
  ADD COLUMN IF NOT EXISTS "strengthText" TEXT,
  ADD COLUMN IF NOT EXISTS "labelImageFileIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "sourceNote" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceConfidence" VARCHAR(16);

CREATE TABLE IF NOT EXISTS "DewormProductPack" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "packType" VARCHAR(16) NOT NULL,
  "quantity" DECIMAL(10,2) NOT NULL,
  "unit" VARCHAR(12) NOT NULL,
  "packLabel" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DewormProductPack_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DewormProductPack_productId_packType_quantity_unit_key" ON "DewormProductPack"("productId", "packType", "quantity", "unit");
CREATE INDEX IF NOT EXISTS "DewormProductPack_productId_idx" ON "DewormProductPack"("productId");
DO $$ BEGIN
  ALTER TABLE "DewormProductPack" ADD CONSTRAINT "DewormProductPack_productId_fkey" FOREIGN KEY ("productId") REFERENCES "DewormProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "DewormProductPrice" (
  "id" TEXT NOT NULL,
  "packId" TEXT NOT NULL,
  "priceKind" VARCHAR(8) NOT NULL DEFAULT 'MRP',
  "amountBdt" DECIMAL(10,2) NOT NULL,
  "effectiveFrom" DATE NOT NULL,
  "source" VARCHAR(160),
  "note" TEXT,
  "createdByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DewormProductPrice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DewormProductPrice_packId_priceKind_effectiveFrom_key" ON "DewormProductPrice"("packId", "priceKind", "effectiveFrom");
CREATE INDEX IF NOT EXISTS "DewormProductPrice_packId_effectiveFrom_idx" ON "DewormProductPrice"("packId", "effectiveFrom");
DO $$ BEGIN
  ALTER TABLE "DewormProductPrice" ADD CONSTRAINT "DewormProductPrice_packId_fkey" FOREIGN KEY ("packId") REFERENCES "DewormProductPack"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
