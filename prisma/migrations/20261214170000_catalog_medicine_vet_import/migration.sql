-- Veterinary medicine import: product type, unverified source text, source ids on variants. Additive only.
ALTER TABLE "CatalogMedicine"
  ADD COLUMN IF NOT EXISTS "productType" VARCHAR(16),
  ADD COLUMN IF NOT EXISTS "sourceClinical" JSONB,
  ADD COLUMN IF NOT EXISTS "animalTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "importFlags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "sourceGroup" VARCHAR(120);
CREATE INDEX IF NOT EXISTS "CatalogMedicine_productType_idx" ON "CatalogMedicine"("productType");

ALTER TABLE "CatalogMedicineVariant"
  ADD COLUMN IF NOT EXISTS "sourceSite" VARCHAR(80),
  ADD COLUMN IF NOT EXISTS "sourceProductId" VARCHAR(80);

-- Fill the new columns for rows imported earlier (their source listing is kept as JSON).
UPDATE "CatalogMedicineVariant"
SET "sourceSite" = COALESCE(NULLIF("listing"->>'source', ''), 'agromukam.com'),
    "sourceProductId" = "listing"->>'source_id'
WHERE "sourceProductId" IS NULL
  AND "listing" IS NOT NULL
  AND jsonb_typeof("listing") = 'object'
  AND COALESCE("listing"->>'source_id', '') <> '';

CREATE INDEX IF NOT EXISTS "CatalogMedicineVariant_sourceSite_sourceProductId_idx" ON "CatalogMedicineVariant"("sourceSite", "sourceProductId");

-- Hard guard against duplicates: one variant per source product. Created only when the existing data is already clean;
-- otherwise the import script still refuses to add duplicates and this notice tells you to clean up first.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "CatalogMedicineVariant"
    WHERE "sourceProductId" IS NOT NULL
    GROUP BY "sourceSite", "sourceProductId" HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'CatalogMedicineVariant has duplicate source products; unique guard not created. Run the import script, it reports them.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "CatalogMedicineVariant_source_unique" ON "CatalogMedicineVariant"("sourceSite", "sourceProductId") WHERE "sourceProductId" IS NOT NULL;
  END IF;
END $$;
