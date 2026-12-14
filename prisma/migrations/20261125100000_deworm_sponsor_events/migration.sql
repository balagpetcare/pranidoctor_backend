-- Change log for deworming brand priority lists (idempotent).
CREATE TABLE IF NOT EXISTS "DewormSponsorEvent" (
  "id" TEXT NOT NULL,
  "genericKey" VARCHAR(160) NOT NULL,
  "dosageForm" VARCHAR(24) NOT NULL,
  "speciesFamily" VARCHAR(24) NOT NULL,
  "action" VARCHAR(16) NOT NULL,
  "actorUserId" TEXT,
  "beforeJson" JSONB,
  "afterJson" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DewormSponsorEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "DewormSponsorEvent_genericKey_dosageForm_speciesFamily_createdAt_idx" ON "DewormSponsorEvent"("genericKey", "dosageForm", "speciesFamily", "createdAt");
CREATE INDEX IF NOT EXISTS "DewormSponsorEvent_createdAt_idx" ON "DewormSponsorEvent"("createdAt");
