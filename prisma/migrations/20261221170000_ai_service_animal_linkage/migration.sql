-- Add optional animal linkage for AI requests and completion records.
ALTER TABLE "AiServiceRequest" ADD COLUMN "animalId" TEXT;
ALTER TABLE "AiServiceRecord" ADD COLUMN "animalId" TEXT;

CREATE INDEX "AiServiceRequest_animalId_idx" ON "AiServiceRequest"("animalId");
CREATE INDEX "AiServiceRecord_animalId_idx" ON "AiServiceRecord"("animalId");

ALTER TABLE "AiServiceRequest"
  ADD CONSTRAINT "AiServiceRequest_animalId_fkey"
  FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AiServiceRecord"
  ADD CONSTRAINT "AiServiceRecord_animalId_fkey"
  FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "HeatReminderKind" AS ENUM ('PREGNANCY_CHECK', 'NEXT_HEAT');
CREATE TYPE "HeatReminderStatus" AS ENUM ('PENDING', 'SENT', 'CANCELLED', 'SKIPPED');

CREATE TABLE "HeatReminder" (
  "id" TEXT NOT NULL,
  "aiServiceRecordId" TEXT NOT NULL,
  "recipientUserId" TEXT NOT NULL,
  "animalId" TEXT NOT NULL,
  "kind" "HeatReminderKind" NOT NULL,
  "scheduledFor" DATE NOT NULL,
  "status" "HeatReminderStatus" NOT NULL DEFAULT 'PENDING',
  "sentAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "dedupeKey" VARCHAR(180) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HeatReminder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HeatReminder_dedupeKey_key" ON "HeatReminder"("dedupeKey");
CREATE INDEX "HeatReminder_status_scheduledFor_idx" ON "HeatReminder"("status", "scheduledFor");
CREATE INDEX "HeatReminder_recipientUserId_createdAt_idx" ON "HeatReminder"("recipientUserId", "createdAt");
ALTER TABLE "HeatReminder" ADD CONSTRAINT "HeatReminder_aiServiceRecordId_fkey" FOREIGN KEY ("aiServiceRecordId") REFERENCES "AiServiceRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HeatReminder" ADD CONSTRAINT "HeatReminder_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HeatReminder" ADD CONSTRAINT "HeatReminder_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
