-- Per-stage pregnancy policies on deworm products + gestation profiles. Idempotent.
ALTER TABLE "DewormProduct"
  ADD COLUMN IF NOT EXISTS "pregnancyEarlyPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS "pregnancyMidPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS "pregnancyLatePolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN';

CREATE TABLE IF NOT EXISTS "PregnancyStageProfile" (
  "id" TEXT NOT NULL,
  "speciesCode" VARCHAR(24) NOT NULL,
  "gestationDays" INTEGER NOT NULL,
  "earlyUntilDay" INTEGER NOT NULL,
  "lateFromDay" INTEGER NOT NULL,
  "status" VARCHAR(12) NOT NULL DEFAULT 'DRAFT',
  "noteBn" TEXT,
  "verifiedByUserId" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PregnancyStageProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PregnancyStageProfile_speciesCode_key" ON "PregnancyStageProfile"("speciesCode");

-- Starting values (typical textbook gestation lengths, split in thirds). DRAFT: not used until a final approver verifies them.
INSERT INTO "PregnancyStageProfile" ("id","speciesCode","gestationDays","earlyUntilDay","lateFromDay","status","noteBn")
SELECT gen_random_uuid()::text, v.code, v.g, v.e, v.l, 'DRAFT', 'প্রাথমিক মান (গর্ভকালের তিন ভাগ) — ভেটেরিনারিয়ান যাচাই বাকি'
FROM (VALUES ('COW',283,94,189),('BUFFALO',310,103,207),('GOAT',150,50,100),('SHEEP',147,49,98),('DOG',63,21,42),('CAT',65,22,43)) AS v(code,g,e,l)
ON CONFLICT ("speciesCode") DO NOTHING;
