-- Additive only: medicine review workflow (ACTIVE / DRAFT / POSTPONED) and a manufacturer company table.
-- Existing rows keep working: reviewStatus defaults to ACTIVE, companyId stays NULL until set.

ALTER TABLE "CatalogMedicine" ADD COLUMN IF NOT EXISTS "reviewStatus" VARCHAR(12) NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "CatalogMedicine" ADD COLUMN IF NOT EXISTS "postponedUntil" TIMESTAMP(3);
ALTER TABLE "CatalogMedicine" ADD COLUMN IF NOT EXISTS "reviewNote" TEXT;
ALTER TABLE "CatalogMedicine" ADD COLUMN IF NOT EXISTS "companyId" TEXT;

CREATE TABLE IF NOT EXISTS "CatalogMedicineCompany" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "country" VARCHAR(80),
    "contact" VARCHAR(200),
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CatalogMedicineCompany_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CatalogMedicineCompany_code_key" ON "CatalogMedicineCompany"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "CatalogMedicineCompany_name_key" ON "CatalogMedicineCompany"("name");
CREATE INDEX IF NOT EXISTS "CatalogMedicine_reviewStatus_idx" ON "CatalogMedicine"("reviewStatus");
CREATE INDEX IF NOT EXISTS "CatalogMedicine_companyId_idx" ON "CatalogMedicine"("companyId");

DO $$ BEGIN
  ALTER TABLE "CatalogMedicine" ADD CONSTRAINT "CatalogMedicine_companyId_fkey"
    FOREIGN KEY ("companyId") REFERENCES "CatalogMedicineCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
