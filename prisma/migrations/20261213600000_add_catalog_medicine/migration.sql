-- Additive only: live medicine catalog tables (promoted from CatalogStaging*). Nothing existing is touched or read.
-- Standalone from the AI knowledge-graph MedicineGeneric/MedicineBrand tables. Re-running is safe.

CREATE TABLE IF NOT EXISTS "CatalogMedicineGeneric" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "name" VARCHAR(400) NOT NULL,
  "refStatus" VARCHAR(12) NOT NULL DEFAULT 'PENDING',
  "refSource" VARCHAR(24),
  "refFetchedAt" TIMESTAMP(3),
  "refComponents" JSONB,
  "withdrawalMilkDays" INTEGER,
  "withdrawalMeatDays" INTEGER,
  "prescriptionRequired" BOOLEAN,
  "doctorNotes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CatalogMedicineGeneric_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CatalogMedicineGeneric_code_key" ON "CatalogMedicineGeneric"("code");
CREATE INDEX IF NOT EXISTS "CatalogMedicineGeneric_refStatus_idx" ON "CatalogMedicineGeneric"("refStatus");
CREATE INDEX IF NOT EXISTS "CatalogMedicineGeneric_name_idx" ON "CatalogMedicineGeneric"("name");

CREATE TABLE IF NOT EXISTS "CatalogMedicine" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "brandName" VARCHAR(300) NOT NULL,
  "displayName" VARCHAR(400) NOT NULL,
  "genericId" TEXT,
  "manufacturer" VARCHAR(200),
  "dosageForm" VARCHAR(80),
  "categoryCode" VARCHAR(64),
  "audience" VARCHAR(16),
  "originTag" VARCHAR(24),
  "speciesHint" TEXT[],
  "source" VARCHAR(32),
  "sourceRef" VARCHAR(500),
  "notes" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CatalogMedicine_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CatalogMedicine_code_key" ON "CatalogMedicine"("code");
CREATE INDEX IF NOT EXISTS "CatalogMedicine_genericId_idx" ON "CatalogMedicine"("genericId");
CREATE INDEX IF NOT EXISTS "CatalogMedicine_categoryCode_idx" ON "CatalogMedicine"("categoryCode");
CREATE INDEX IF NOT EXISTS "CatalogMedicine_originTag_idx" ON "CatalogMedicine"("originTag");
CREATE INDEX IF NOT EXISTS "CatalogMedicine_brandName_idx" ON "CatalogMedicine"("brandName");

CREATE TABLE IF NOT EXISTS "CatalogMedicineVariant" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "medicineId" TEXT NOT NULL,
  "name" VARCHAR(400) NOT NULL,
  "strength" VARCHAR(120),
  "packSize" VARCHAR(60),
  "packUnit" VARCHAR(24),
  "sku" VARCHAR(80),
  "priceRefBdt" DECIMAL(12,2),
  "priceSellBdt" DECIMAL(12,2),
  "stockStatus" VARCHAR(24),
  "listing" JSONB,
  "images" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CatalogMedicineVariant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CatalogMedicineVariant_code_key" ON "CatalogMedicineVariant"("code");
CREATE INDEX IF NOT EXISTS "CatalogMedicineVariant_medicineId_idx" ON "CatalogMedicineVariant"("medicineId");

DO $$ BEGIN
  ALTER TABLE "CatalogMedicine" ADD CONSTRAINT "CatalogMedicine_genericId_fkey"
    FOREIGN KEY ("genericId") REFERENCES "CatalogMedicineGeneric"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "CatalogMedicineVariant" ADD CONSTRAINT "CatalogMedicineVariant_medicineId_fkey"
    FOREIGN KEY ("medicineId") REFERENCES "CatalogMedicine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
