-- Additive only: new columns and tables. No data is changed or removed.
ALTER TABLE "ChatBlock" ADD COLUMN IF NOT EXISTS "blockedUntil" TIMESTAMP(3);
ALTER TABLE "TelemedConversation" ADD COLUMN IF NOT EXISTS "closesAt" TIMESTAMP(3);

-- Inbox lookups by participant (both apps poll this) must not scan the whole table.
CREATE INDEX IF NOT EXISTS "TelemedConversation_patientUserId_updatedAt_idx" ON "TelemedConversation"("patientUserId", "updatedAt");
CREATE INDEX IF NOT EXISTS "TelemedConversation_doctorUserId_updatedAt_idx" ON "TelemedConversation"("doctorUserId", "updatedAt");

CREATE TABLE IF NOT EXISTS "TelemedPrescription" (
  "id" TEXT NOT NULL,
  "consultationId" TEXT NOT NULL,
  "conversationId" TEXT,
  "doctorUserId" TEXT NOT NULL,
  "patientUserId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "serial" TEXT,
  "data" JSONB NOT NULL,
  "followUpDays" INTEGER,
  "followUpAt" TIMESTAMP(3),
  "chatWindowHours" INTEGER,
  "submittedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelemedPrescription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TelemedPrescription_serial_key" ON "TelemedPrescription"("serial");
CREATE UNIQUE INDEX IF NOT EXISTS "TelemedPrescription_consultationId_version_key" ON "TelemedPrescription"("consultationId", "version");
CREATE INDEX IF NOT EXISTS "TelemedPrescription_consultationId_status_idx" ON "TelemedPrescription"("consultationId", "status");
CREATE INDEX IF NOT EXISTS "TelemedPrescription_patientUserId_status_submittedAt_idx" ON "TelemedPrescription"("patientUserId", "status", "submittedAt");
CREATE INDEX IF NOT EXISTS "TelemedPrescription_doctorUserId_status_updatedAt_idx" ON "TelemedPrescription"("doctorUserId", "status", "updatedAt");

CREATE TABLE IF NOT EXISTS "TelemedQuestionnaire" (
  "id" TEXT NOT NULL,
  "consultationId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "doctorUserId" TEXT NOT NULL,
  "patientUserId" TEXT NOT NULL,
  "title" VARCHAR(120) NOT NULL,
  "questions" JSONB NOT NULL,
  "answers" JSONB,
  "status" TEXT NOT NULL DEFAULT 'SENT',
  "answeredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelemedQuestionnaire_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TelemedQuestionnaire_consultationId_createdAt_idx" ON "TelemedQuestionnaire"("consultationId", "createdAt");
CREATE INDEX IF NOT EXISTS "TelemedQuestionnaire_patientUserId_status_idx" ON "TelemedQuestionnaire"("patientUserId", "status");
