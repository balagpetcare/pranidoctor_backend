-- Drug-class rotation plans for the deworming engine (admin-authored sequence). Idempotent, additive.
CREATE TABLE IF NOT EXISTS "DewormRotationPlan" (
  "id" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "speciesFamily" VARCHAR(24) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "noteInternal" TEXT,
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DewormRotationPlan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DewormRotationPlan_targetId_speciesFamily_key"
  ON "DewormRotationPlan"("targetId","speciesFamily");

CREATE TABLE IF NOT EXISTS "DewormRotationStep" (
  "id" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "stepNo" INTEGER NOT NULL,
  "drugClass" VARCHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DewormRotationStep_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DewormRotationStep_planId_stepNo_key" ON "DewormRotationStep"("planId","stepNo");
CREATE INDEX IF NOT EXISTS "DewormRotationStep_planId_idx" ON "DewormRotationStep"("planId");

DO $$ BEGIN
  ALTER TABLE "DewormRotationPlan" ADD CONSTRAINT "DewormRotationPlan_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "DewormTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "DewormRotationStep" ADD CONSTRAINT "DewormRotationStep_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DewormRotationPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
