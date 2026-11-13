-- Provider service offerings ("gigs"): additive, idempotent.

DO $$ BEGIN
  CREATE TYPE "ProviderServiceMode" AS ENUM
    ('ONLINE_CONSULTATION', 'HOME_VISIT', 'CLINIC_VISIT', 'EMERGENCY', 'FIELD_SERVICE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "ProviderServiceOffering" (
  "id" TEXT NOT NULL,
  "kind" "ProviderKind" NOT NULL,
  "providerId" TEXT NOT NULL,
  "title" VARCHAR(120) NOT NULL,
  "description" VARCHAR(1000),
  "mode" "ProviderServiceMode" NOT NULL,
  "priceBdt" DECIMAL(12,2) NOT NULL,
  "durationMinutes" INTEGER,
  "species" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "adminHidden" BOOLEAN NOT NULL DEFAULT false,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProviderServiceOffering_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ProviderServiceOffering_kind_providerId_isActive_sortOrder_idx"
  ON "ProviderServiceOffering"("kind", "providerId", "isActive", "sortOrder");
