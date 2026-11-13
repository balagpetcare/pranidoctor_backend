-- Idempotent: safe to re-run after a partial earlier attempt.
-- Deworming product catalog (label dose + withdrawal live on the product, never in rules or code).
CREATE TABLE IF NOT EXISTS "DewormProduct" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "brandNameBn" TEXT NOT NULL,
  "brandNameEn" TEXT NOT NULL,
  "genericNameBn" TEXT NOT NULL,
  "genericNameEn" TEXT NOT NULL,
  "companyId" TEXT,
  "targetCodes" TEXT[],
  "groupCodes" TEXT[],
  "drugClass" VARCHAR(64),
  "routeBn" TEXT,
  "labelDoseText" TEXT,
  "ageRestrictionText" TEXT,
  "meatDays" INTEGER,
  "meatProhibited" BOOLEAN NOT NULL DEFAULT false,
  "milkHours" INTEGER,
  "milkProhibited" BOOLEAN NOT NULL DEFAULT false,
  "eggDays" INTEGER,
  "eggProhibited" BOOLEAN NOT NULL DEFAULT false,
  "registrationNumber" VARCHAR(64),
  "registrationExpiry" DATE,
  "labelVersion" VARCHAR(64),
  "labelUrl" TEXT,
  "verification" "VaccineProductVerification" NOT NULL DEFAULT 'UNVERIFIED',
  "verifiedByUserId" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DewormProduct_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DewormProduct_code_key" ON "DewormProduct"("code");
CREATE INDEX IF NOT EXISTS "DewormProduct_companyId_idx" ON "DewormProduct"("companyId");
CREATE INDEX IF NOT EXISTS "DewormProduct_verification_isActive_idx" ON "DewormProduct"("verification", "isActive");
DO $$ BEGIN
  ALTER TABLE "DewormProduct" ADD CONSTRAINT "DewormProduct_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "vet_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "DewormEvent" ADD COLUMN IF NOT EXISTS "productId" TEXT;
ALTER TABLE "DewormPlanItem" ADD COLUMN IF NOT EXISTS "productId" TEXT;
CREATE INDEX IF NOT EXISTS "DewormEvent_productId_idx" ON "DewormEvent"("productId");
CREATE INDEX IF NOT EXISTS "DewormPlanItem_productId_idx" ON "DewormPlanItem"("productId");
DO $$ BEGIN
  ALTER TABLE "DewormEvent" ADD CONSTRAINT "DewormEvent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "DewormProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "DewormPlanItem" ADD CONSTRAINT "DewormPlanItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "DewormProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
