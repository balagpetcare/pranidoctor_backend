-- Additive only: four new STAGING tables for the shop/medicine catalog import. Nothing existing is touched or read.
-- JSON import files land here unchanged for review / vet verification before promotion. Re-running is safe.

CREATE TABLE IF NOT EXISTS "CatalogImportBatch" (
  "id" TEXT NOT NULL,
  "kind" VARCHAR(16) NOT NULL,
  "sourceFile" VARCHAR(200) NOT NULL,
  "checksum" VARCHAR(64) NOT NULL,
  "version" VARCHAR(16),
  "generatedAt" VARCHAR(32),
  "recordCount" INTEGER NOT NULL DEFAULT 0,
  "meta" JSONB NOT NULL DEFAULT '{}',
  "status" VARCHAR(16) NOT NULL DEFAULT 'STAGED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CatalogImportBatch_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CatalogImportBatch_kind_checksum_key" ON "CatalogImportBatch"("kind", "checksum");
CREATE INDEX IF NOT EXISTS "CatalogImportBatch_kind_status_idx" ON "CatalogImportBatch"("kind", "status");

CREATE TABLE IF NOT EXISTS "CatalogStagingCategory" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "parentCode" VARCHAR(64),
  "nameBn" VARCHAR(200) NOT NULL,
  "nameEn" VARCHAR(200) NOT NULL,
  "scope" VARCHAR(16),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CatalogStagingCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CatalogStagingCategory_batchId_code_key" ON "CatalogStagingCategory"("batchId", "code");
CREATE INDEX IF NOT EXISTS "CatalogStagingCategory_batchId_parentCode_idx" ON "CatalogStagingCategory"("batchId", "parentCode");

CREATE TABLE IF NOT EXISTS "CatalogStagingProduct" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "nameEn" VARCHAR(300) NOT NULL,
  "categoryCode" VARCHAR(64),
  "audience" VARCHAR(16),
  "source" VARCHAR(32),
  "reviewFlag" VARCHAR(40),
  "variantCount" INTEGER NOT NULL DEFAULT 0,
  "listingCount" INTEGER NOT NULL DEFAULT 0,
  "payload" JSONB NOT NULL,
  "reviewState" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "reviewNote" VARCHAR(500),
  "promotedAt" TIMESTAMP(3),
  "promotedRef" VARCHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CatalogStagingProduct_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CatalogStagingProduct_batchId_code_key" ON "CatalogStagingProduct"("batchId", "code");
CREATE INDEX IF NOT EXISTS "CatalogStagingProduct_batchId_categoryCode_idx" ON "CatalogStagingProduct"("batchId", "categoryCode");
CREATE INDEX IF NOT EXISTS "CatalogStagingProduct_batchId_reviewState_idx" ON "CatalogStagingProduct"("batchId", "reviewState");
CREATE INDEX IF NOT EXISTS "CatalogStagingProduct_code_idx" ON "CatalogStagingProduct"("code");

CREATE TABLE IF NOT EXISTS "CatalogStagingMedicine" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "brandName" VARCHAR(300) NOT NULL,
  "genericCode" VARCHAR(64),
  "genericName" VARCHAR(400),
  "manufacturer" VARCHAR(200),
  "dosageForm" VARCHAR(80),
  "categoryCode" VARCHAR(64),
  "audience" VARCHAR(16),
  "originTag" VARCHAR(24),
  "reviewFlag" VARCHAR(40),
  "variantCount" INTEGER NOT NULL DEFAULT 0,
  "payload" JSONB NOT NULL,
  "reviewState" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "reviewNote" VARCHAR(500),
  "promotedAt" TIMESTAMP(3),
  "promotedRef" VARCHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CatalogStagingMedicine_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CatalogStagingMedicine_batchId_code_key" ON "CatalogStagingMedicine"("batchId", "code");
CREATE INDEX IF NOT EXISTS "CatalogStagingMedicine_batchId_originTag_idx" ON "CatalogStagingMedicine"("batchId", "originTag");
CREATE INDEX IF NOT EXISTS "CatalogStagingMedicine_batchId_genericCode_idx" ON "CatalogStagingMedicine"("batchId", "genericCode");
CREATE INDEX IF NOT EXISTS "CatalogStagingMedicine_batchId_reviewState_idx" ON "CatalogStagingMedicine"("batchId", "reviewState");
CREATE INDEX IF NOT EXISTS "CatalogStagingMedicine_code_idx" ON "CatalogStagingMedicine"("code");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CatalogStagingCategory_batchId_fkey') THEN
    ALTER TABLE "CatalogStagingCategory" ADD CONSTRAINT "CatalogStagingCategory_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CatalogImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CatalogStagingProduct_batchId_fkey') THEN
    ALTER TABLE "CatalogStagingProduct" ADD CONSTRAINT "CatalogStagingProduct_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CatalogImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CatalogStagingMedicine_batchId_fkey') THEN
    ALTER TABLE "CatalogStagingMedicine" ADD CONSTRAINT "CatalogStagingMedicine_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CatalogImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
