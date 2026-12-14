-- Owner's one-tap daily condition report (one row per animal per Asia/Dhaka calendar day). Idempotent.
CREATE TABLE IF NOT EXISTS "AnimalDailyCheckin" (
  "id" TEXT NOT NULL,
  "animalId" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "dayKey" VARCHAR(10) NOT NULL,
  "status" VARCHAR(16) NOT NULL,
  "signs" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AnimalDailyCheckin_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AnimalDailyCheckin_animalId_dayKey_key" ON "AnimalDailyCheckin"("animalId", "dayKey");
CREATE INDEX IF NOT EXISTS "AnimalDailyCheckin_ownerId_dayKey_idx" ON "AnimalDailyCheckin"("ownerId", "dayKey");
DO $$ BEGIN
  ALTER TABLE "AnimalDailyCheckin" ADD CONSTRAINT "AnimalDailyCheckin_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
