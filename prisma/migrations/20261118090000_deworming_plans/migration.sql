-- Deworming engine: owner history declaration, events, plans, plan items and reminders.
-- Reuses VaccinationSubjectKind / HistoryDeclaration / RecordSource / Verification / PlanStatus / PlanItemStatus / VaccineReminderKind / VaccineReminderStatus.
CREATE TABLE "DewormSubjectSetup" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "subjectKind" "VaccinationSubjectKind" NOT NULL,
  "subjectId" TEXT NOT NULL,
  "historyDeclaration" "VaccinationHistoryDeclaration",
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DewormSubjectSetup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DewormSubjectSetup_subjectKind_subjectId_key" ON "DewormSubjectSetup"("subjectKind", "subjectId");
CREATE INDEX "DewormSubjectSetup_customerId_idx" ON "DewormSubjectSetup"("customerId");

CREATE TABLE "DewormEvent" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "subjectKind" "VaccinationSubjectKind" NOT NULL,
  "subjectId" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "ruleVersionId" TEXT,
  "administeredOn" DATE NOT NULL,
  "weightKg" DECIMAL(8,2),
  "doseText" TEXT,
  "batchNo" TEXT,
  "administeredByUserId" TEXT,
  "administeredByName" TEXT,
  "coveredCount" INTEGER,
  "source" "VaccinationRecordSource" NOT NULL,
  "verification" "VaccinationVerification" NOT NULL DEFAULT 'UNVERIFIED',
  "verifiedByUserId" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "notes" TEXT,
  "dedupeKey" VARCHAR(160) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "DewormEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DewormEvent_dedupeKey_key" ON "DewormEvent"("dedupeKey");
CREATE INDEX "DewormEvent_subjectKind_subjectId_administeredOn_idx" ON "DewormEvent"("subjectKind", "subjectId", "administeredOn");
CREATE INDEX "DewormEvent_customerId_idx" ON "DewormEvent"("customerId");
CREATE INDEX "DewormEvent_targetId_idx" ON "DewormEvent"("targetId");
ALTER TABLE "DewormEvent" ADD CONSTRAINT "DewormEvent_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "DewormTarget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DewormEvent" ADD CONSTRAINT "DewormEvent_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "DewormRuleVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "DewormPlan" (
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
  CONSTRAINT "DewormPlan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DewormPlan_subjectKind_subjectId_versionNo_key" ON "DewormPlan"("subjectKind", "subjectId", "versionNo");
CREATE INDEX "DewormPlan_customerId_status_idx" ON "DewormPlan"("customerId", "status");

CREATE TABLE "DewormPlanItem" (
  "id" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "ruleVersionId" TEXT,
  "treatmentNo" INTEGER,
  "plannedOn" DATE NOT NULL,
  "windowEndOn" DATE,
  "engineStatus" VARCHAR(32) NOT NULL,
  "status" "VaccinationPlanItemStatus" NOT NULL DEFAULT 'PLANNED',
  "vetNoteBn" TEXT,
  "overrideReason" TEXT,
  "completedEventId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DewormPlanItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DewormPlanItem_planId_idx" ON "DewormPlanItem"("planId");
CREATE INDEX "DewormPlanItem_targetId_idx" ON "DewormPlanItem"("targetId");
ALTER TABLE "DewormPlanItem" ADD CONSTRAINT "DewormPlanItem_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DewormPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DewormPlanItem" ADD CONSTRAINT "DewormPlanItem_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "DewormTarget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DewormPlanItem" ADD CONSTRAINT "DewormPlanItem_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "DewormRuleVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "DewormReminder" (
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
  CONSTRAINT "DewormReminder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DewormReminder_dedupeKey_key" ON "DewormReminder"("dedupeKey");
CREATE INDEX "DewormReminder_status_scheduledFor_idx" ON "DewormReminder"("status", "scheduledFor");
CREATE INDEX "DewormReminder_planItemId_idx" ON "DewormReminder"("planItemId");
ALTER TABLE "DewormReminder" ADD CONSTRAINT "DewormReminder_planItemId_fkey" FOREIGN KEY ("planItemId") REFERENCES "DewormPlanItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
