-- Clinical verification center (maker-checker). Idempotent.
ALTER TABLE "DewormProduct"
  ADD COLUMN IF NOT EXISTS "submittedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "vetReviewedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "vetReviewedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "vetReviewHash" VARCHAR(64);

ALTER TABLE "DewormRuleVersion"
  ADD COLUMN IF NOT EXISTS "vetReviewedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "vetReviewedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "vetReviewHash" VARCHAR(64);

CREATE TABLE IF NOT EXISTS "ClinicalReviewer" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "domain" VARCHAR(24) NOT NULL DEFAULT 'DEWORMING',
  "role" VARCHAR(16) NOT NULL,
  "vetLicenseNo" VARCHAR(64),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "grantedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ClinicalReviewer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ClinicalReviewer_userId_domain_role_key" ON "ClinicalReviewer"("userId", "domain", "role");
CREATE INDEX IF NOT EXISTS "ClinicalReviewer_domain_role_isActive_idx" ON "ClinicalReviewer"("domain", "role", "isActive");

CREATE TABLE IF NOT EXISTS "ClinicalVerificationEvent" (
  "id" TEXT NOT NULL,
  "domain" VARCHAR(24) NOT NULL DEFAULT 'DEWORMING',
  "entityType" VARCHAR(16) NOT NULL,
  "entityId" TEXT NOT NULL,
  "entityLabel" TEXT,
  "action" VARCHAR(24) NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "actorRole" VARCHAR(16) NOT NULL,
  "checklist" JSONB,
  "note" TEXT,
  "contentHash" VARCHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClinicalVerificationEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ClinicalVerificationEvent_domain_entityType_entityId_createdAt_idx" ON "ClinicalVerificationEvent"("domain", "entityType", "entityId", "createdAt");
CREATE INDEX IF NOT EXISTS "ClinicalVerificationEvent_actorUserId_createdAt_idx" ON "ClinicalVerificationEvent"("actorUserId", "createdAt");
