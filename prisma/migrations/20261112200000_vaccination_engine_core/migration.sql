-- Vaccination engine core: rules, products, events, plans, reminders, sponsorship, co-admin.
-- Additive only. Clinical values are authored later by the owner through reviewed rule versions.

-- CreateEnum
CREATE TYPE "VaccinationSubjectKind" AS ENUM ('ANIMAL_PROFILE', 'LIVESTOCK', 'FLOCK');
CREATE TYPE "VaccineRuleStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN');
CREATE TYPE "VaccineRuleSex" AS ENUM ('ALL', 'MALE', 'FEMALE');
CREATE TYPE "VaccineRulePregnancyPolicy" AS ENUM ('NO_RESTRICTION', 'DEFER', 'CONTRAINDICATED');
CREATE TYPE "VaccineCatchUpAction" AS ENUM ('START_PRIMARY', 'BOOSTER_ONLY', 'SKIP', 'VET_REVIEW');
CREATE TYPE "VaccinationHistoryDeclaration" AS ENUM ('NONE_GIVEN', 'SOME_GIVEN', 'UNKNOWN');
CREATE TYPE "VaccinationRecordSource" AS ENUM ('OWNER', 'TECHNICIAN', 'VET', 'IMPORTED');
CREATE TYPE "VaccinationVerification" AS ENUM ('UNVERIFIED', 'VERIFIED', 'REJECTED');
CREATE TYPE "VaccineProductVerification" AS ENUM ('UNVERIFIED', 'VERIFIED', 'WITHDRAWN');
CREATE TYPE "VaccinationPlanStatus" AS ENUM ('DRAFT', 'AUTHORIZED', 'SUPERSEDED', 'CANCELLED');
CREATE TYPE "VaccinationPlanItemStatus" AS ENUM ('PLANNED', 'DEFERRED', 'REMOVED', 'COMPLETED');
CREATE TYPE "VaccineReminderKind" AS ENUM ('UPCOMING', 'DUE_TODAY', 'OVERDUE');
CREATE TYPE "VaccineReminderStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'CANCELLED', 'SKIPPED');
CREATE TYPE "VaccineCoAdminState" AS ENUM ('ALLOWED_SAME_VISIT', 'ALLOWED_WITH_CONDITIONS', 'SEPARATE_VISIT_REQUIRED', 'DO_NOT_COADMINISTER', 'EVIDENCE_INSUFFICIENT');

-- CreateTable
CREATE TABLE "VaccineRule" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(96) NOT NULL,
  "diseaseId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccineRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccineRuleVersion" (
  "id" TEXT NOT NULL,
  "ruleId" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "status" "VaccineRuleStatus" NOT NULL DEFAULT 'DRAFT',
  "groupCodes" TEXT[],
  "sex" "VaccineRuleSex" NOT NULL DEFAULT 'ALL',
  "minAgeDays" INTEGER,
  "maxAgeDays" INTEGER,
  "doses" JSONB NOT NULL DEFAULT '[]',
  "recurringIntervalDays" INTEGER,
  "recurringGraceDays" INTEGER,
  "pregnancyPolicy" "VaccineRulePregnancyPolicy",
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
  CONSTRAINT "VaccineRuleVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccineRuleCatchUp" (
  "id" TEXT NOT NULL,
  "versionId" TEXT NOT NULL,
  "minAgeDays" INTEGER NOT NULL,
  "maxAgeDays" INTEGER,
  "action" "VaccineCatchUpAction" NOT NULL,
  "doseNo" INTEGER,
  "noteBn" TEXT,
  CONSTRAINT "VaccineRuleCatchUp_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccineProduct" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "brandNameBn" TEXT NOT NULL,
  "brandNameEn" TEXT NOT NULL,
  "genericNameBn" TEXT NOT NULL,
  "genericNameEn" TEXT NOT NULL,
  "companyId" TEXT,
  "diseaseCodes" TEXT[],
  "groupCodes" TEXT[],
  "routeBn" TEXT,
  "doseText" TEXT,
  "ageRestrictionText" TEXT,
  "storageText" TEXT,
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
  CONSTRAINT "VaccineProduct_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccineSponsorship" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "sponsorCompanyId" TEXT NOT NULL,
  "boostScore" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "regionScope" TEXT[],
  "effectiveFrom" DATE NOT NULL,
  "effectiveUntil" DATE,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "approvedByUserId" TEXT,
  "noteInternal" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccineSponsorship_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccineProductSuggestionLog" (
  "id" TEXT NOT NULL,
  "planItemId" TEXT,
  "diseaseCode" VARCHAR(32) NOT NULL,
  "groupCode" VARCHAR(48) NOT NULL,
  "shownProductIds" TEXT[],
  "rankingJson" JSONB NOT NULL,
  "actorUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VaccineProductSuggestionLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccinationSubjectSetup" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "subjectKind" "VaccinationSubjectKind" NOT NULL,
  "subjectId" TEXT NOT NULL,
  "groupId" TEXT,
  "historyDeclaration" "VaccinationHistoryDeclaration",
  "trackingStartOn" DATE,
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccinationSubjectSetup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccinationEvent" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "subjectKind" "VaccinationSubjectKind" NOT NULL,
  "subjectId" TEXT NOT NULL,
  "diseaseId" TEXT NOT NULL,
  "productId" TEXT,
  "ruleVersionId" TEXT,
  "doseNo" INTEGER,
  "administeredOn" DATE NOT NULL,
  "batchNo" TEXT,
  "expiryOn" DATE,
  "doseText" TEXT,
  "route" TEXT,
  "site" TEXT,
  "administeredByUserId" TEXT,
  "administeredByName" TEXT,
  "coveredCount" INTEGER,
  "source" "VaccinationRecordSource" NOT NULL,
  "verification" "VaccinationVerification" NOT NULL DEFAULT 'UNVERIFIED',
  "verifiedByUserId" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "evidenceUploadId" TEXT,
  "snapshotJson" JSONB,
  "notes" TEXT,
  "dedupeKey" VARCHAR(160) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "VaccinationEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VaccinationEvent_dose_positive" CHECK ("doseNo" IS NULL OR "doseNo" > 0),
  CONSTRAINT "VaccinationEvent_covered_positive" CHECK ("coveredCount" IS NULL OR "coveredCount" > 0)
);

CREATE TABLE "VaccinationPlan" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "subjectKind" "VaccinationSubjectKind" NOT NULL,
  "subjectId" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "status" "VaccinationPlanStatus" NOT NULL DEFAULT 'DRAFT',
  "evaluatedOn" DATE NOT NULL,
  "engineVersion" VARCHAR(32) NOT NULL,
  "snapshotJson" JSONB NOT NULL,
  "vetNoteBn" TEXT,
  "createdByUserId" TEXT,
  "authorizedByUserId" TEXT,
  "authorizedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccinationPlan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccinationPlanItem" (
  "id" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "diseaseId" TEXT NOT NULL,
  "ruleVersionId" TEXT,
  "doseNo" INTEGER,
  "plannedOn" DATE NOT NULL,
  "windowEndOn" DATE,
  "engineStatus" VARCHAR(32) NOT NULL,
  "status" "VaccinationPlanItemStatus" NOT NULL DEFAULT 'PLANNED',
  "productId" TEXT,
  "visitKey" VARCHAR(32),
  "vetNoteBn" TEXT,
  "overrideReason" TEXT,
  "completedEventId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccinationPlanItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccineReminder" (
  "id" TEXT NOT NULL,
  "planItemId" TEXT NOT NULL,
  "recipientUserId" TEXT NOT NULL,
  "kind" "VaccineReminderKind" NOT NULL,
  "leadDays" INTEGER NOT NULL DEFAULT 0,
  "scheduledFor" DATE NOT NULL,
  "status" "VaccineReminderStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "sentAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "dedupeKey" VARCHAR(160) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccineReminder_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VaccineCoAdminRule" (
  "id" TEXT NOT NULL,
  "diseaseAId" TEXT NOT NULL,
  "diseaseBId" TEXT NOT NULL,
  "groupCode" VARCHAR(48),
  "state" "VaccineCoAdminState" NOT NULL,
  "conditionsBn" TEXT,
  "sourceNote" TEXT,
  "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
  "reviewerUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccineCoAdminRule_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE UNIQUE INDEX "VaccineRule_code_key" ON "VaccineRule"("code");
CREATE INDEX "VaccineRule_diseaseId_idx" ON "VaccineRule"("diseaseId");
CREATE UNIQUE INDEX "VaccineRuleVersion_ruleId_versionNo_key" ON "VaccineRuleVersion"("ruleId", "versionNo");
CREATE INDEX "VaccineRuleVersion_status_idx" ON "VaccineRuleVersion"("status");
CREATE INDEX "VaccineRuleCatchUp_versionId_idx" ON "VaccineRuleCatchUp"("versionId");
CREATE UNIQUE INDEX "VaccineProduct_code_key" ON "VaccineProduct"("code");
CREATE INDEX "VaccineProduct_companyId_idx" ON "VaccineProduct"("companyId");
CREATE INDEX "VaccineProduct_verification_isActive_idx" ON "VaccineProduct"("verification", "isActive");
CREATE INDEX "VaccineSponsorship_productId_isActive_idx" ON "VaccineSponsorship"("productId", "isActive");
CREATE INDEX "VaccineSponsorship_sponsorCompanyId_idx" ON "VaccineSponsorship"("sponsorCompanyId");
CREATE INDEX "VaccineProductSuggestionLog_planItemId_idx" ON "VaccineProductSuggestionLog"("planItemId");
CREATE INDEX "VaccineProductSuggestionLog_createdAt_idx" ON "VaccineProductSuggestionLog"("createdAt");
CREATE UNIQUE INDEX "VaccinationSubjectSetup_subjectKind_subjectId_key" ON "VaccinationSubjectSetup"("subjectKind", "subjectId");
CREATE INDEX "VaccinationSubjectSetup_customerId_idx" ON "VaccinationSubjectSetup"("customerId");
CREATE UNIQUE INDEX "VaccinationEvent_dedupeKey_key" ON "VaccinationEvent"("dedupeKey");
CREATE INDEX "VaccinationEvent_subjectKind_subjectId_administeredOn_idx" ON "VaccinationEvent"("subjectKind", "subjectId", "administeredOn");
CREATE INDEX "VaccinationEvent_customerId_idx" ON "VaccinationEvent"("customerId");
CREATE INDEX "VaccinationEvent_diseaseId_idx" ON "VaccinationEvent"("diseaseId");
CREATE UNIQUE INDEX "VaccinationPlan_subjectKind_subjectId_versionNo_key" ON "VaccinationPlan"("subjectKind", "subjectId", "versionNo");
CREATE INDEX "VaccinationPlan_customerId_status_idx" ON "VaccinationPlan"("customerId", "status");
CREATE INDEX "VaccinationPlanItem_planId_idx" ON "VaccinationPlanItem"("planId");
CREATE INDEX "VaccinationPlanItem_diseaseId_idx" ON "VaccinationPlanItem"("diseaseId");
CREATE UNIQUE INDEX "VaccineReminder_dedupeKey_key" ON "VaccineReminder"("dedupeKey");
CREATE INDEX "VaccineReminder_status_scheduledFor_idx" ON "VaccineReminder"("status", "scheduledFor");
CREATE INDEX "VaccineReminder_planItemId_idx" ON "VaccineReminder"("planItemId");
CREATE UNIQUE INDEX "VaccineCoAdminRule_diseaseAId_diseaseBId_groupCode_key" ON "VaccineCoAdminRule"("diseaseAId", "diseaseBId", "groupCode");
CREATE INDEX "VaccineCoAdminRule_status_idx" ON "VaccineCoAdminRule"("status");

-- Foreign keys
ALTER TABLE "VaccineRule" ADD CONSTRAINT "VaccineRule_diseaseId_fkey" FOREIGN KEY ("diseaseId") REFERENCES "VaccineDisease"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VaccineRuleVersion" ADD CONSTRAINT "VaccineRuleVersion_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "VaccineRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VaccineRuleCatchUp" ADD CONSTRAINT "VaccineRuleCatchUp_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VaccineRuleVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VaccineProduct" ADD CONSTRAINT "VaccineProduct_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "vet_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VaccineSponsorship" ADD CONSTRAINT "VaccineSponsorship_productId_fkey" FOREIGN KEY ("productId") REFERENCES "VaccineProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VaccineSponsorship" ADD CONSTRAINT "VaccineSponsorship_sponsorCompanyId_fkey" FOREIGN KEY ("sponsorCompanyId") REFERENCES "vet_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VaccinationSubjectSetup" ADD CONSTRAINT "VaccinationSubjectSetup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "VaccinationGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VaccinationEvent" ADD CONSTRAINT "VaccinationEvent_diseaseId_fkey" FOREIGN KEY ("diseaseId") REFERENCES "VaccineDisease"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VaccinationEvent" ADD CONSTRAINT "VaccinationEvent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "VaccineProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VaccinationEvent" ADD CONSTRAINT "VaccinationEvent_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "VaccineRuleVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VaccinationPlanItem" ADD CONSTRAINT "VaccinationPlanItem_planId_fkey" FOREIGN KEY ("planId") REFERENCES "VaccinationPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VaccinationPlanItem" ADD CONSTRAINT "VaccinationPlanItem_diseaseId_fkey" FOREIGN KEY ("diseaseId") REFERENCES "VaccineDisease"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VaccinationPlanItem" ADD CONSTRAINT "VaccinationPlanItem_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "VaccineRuleVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VaccinationPlanItem" ADD CONSTRAINT "VaccinationPlanItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "VaccineProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VaccineReminder" ADD CONSTRAINT "VaccineReminder_planItemId_fkey" FOREIGN KEY ("planItemId") REFERENCES "VaccinationPlanItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VaccineCoAdminRule" ADD CONSTRAINT "VaccineCoAdminRule_diseaseAId_fkey" FOREIGN KEY ("diseaseAId") REFERENCES "VaccineDisease"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VaccineCoAdminRule" ADD CONSTRAINT "VaccineCoAdminRule_diseaseBId_fkey" FOREIGN KEY ("diseaseBId") REFERENCES "VaccineDisease"("id") ON DELETE CASCADE ON UPDATE CASCADE;
