-- Deworming engine: target catalog + versioned rule library (reuses VaccineRuleStatus / VaccineRuleSex / VaccinationCatalogStatus).
CREATE TYPE "DewormScheduleMode" AS ENUM ('ROUTINE', 'ON_INDICATION');
CREATE TYPE "DewormReproPolicy" AS ENUM ('NO_RESTRICTION', 'PRODUCT_CHECK', 'VET_REVIEW', 'DEFER', 'CONTRAINDICATED');
CREATE TYPE "DewormUnknownHistoryPolicy" AS ENUM ('DUE_NOW', 'VET_REVIEW');

CREATE TABLE "DewormTarget" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(48) NOT NULL,
  "nameBn" TEXT NOT NULL,
  "nameEn" TEXT NOT NULL,
  "notesBn" TEXT,
  "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DewormTarget_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DewormTarget_code_key" ON "DewormTarget"("code");
CREATE INDEX "DewormTarget_status_sortOrder_idx" ON "DewormTarget"("status", "sortOrder");

CREATE TABLE "DewormRule" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(96) NOT NULL,
  "targetId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DewormRule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DewormRule_code_key" ON "DewormRule"("code");
CREATE INDEX "DewormRule_targetId_idx" ON "DewormRule"("targetId");
ALTER TABLE "DewormRule" ADD CONSTRAINT "DewormRule_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "DewormTarget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "DewormRuleVersion" (
  "id" TEXT NOT NULL,
  "ruleId" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "status" "VaccineRuleStatus" NOT NULL DEFAULT 'DRAFT',
  "groupCodes" TEXT[],
  "scheduleMode" "DewormScheduleMode" NOT NULL DEFAULT 'ROUTINE',
  "sex" "VaccineRuleSex" NOT NULL DEFAULT 'ALL',
  "minAgeDays" INTEGER,
  "maxAgeDays" INTEGER,
  "bands" JSONB NOT NULL DEFAULT '[]',
  "weightRequired" BOOLEAN NOT NULL DEFAULT true,
  "weightMaxAgeDays" INTEGER,
  "pregnancyPolicy" "DewormReproPolicy",
  "lactationPolicy" "DewormReproPolicy",
  "unknownHistoryPolicy" "DewormUnknownHistoryPolicy",
  "instructionsBn" TEXT,
  "sourceNote" TEXT,
  "authorUserId" TEXT,
  "reviewerUserId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "activatedAt" TIMESTAMP(3),
  "effectiveFrom" DATE,
  "effectiveUntil" DATE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DewormRuleVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DewormRuleVersion_ruleId_versionNo_key" ON "DewormRuleVersion"("ruleId", "versionNo");
CREATE INDEX "DewormRuleVersion_status_idx" ON "DewormRuleVersion"("status");
ALTER TABLE "DewormRuleVersion" ADD CONSTRAINT "DewormRuleVersion_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "DewormRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
