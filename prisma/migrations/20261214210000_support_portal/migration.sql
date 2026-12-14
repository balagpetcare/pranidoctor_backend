-- Support portal: tickets from any requester type, assignment/escalation/SLA, staff notes, temporary account lock.
-- Additive and idempotent. No enum values are added, so no ownership of existing enum types is needed.

DO $$ BEGIN
  CREATE TYPE "SupportRequesterType" AS ENUM ('FARMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER', 'ORGANIZATION');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "SupportTicket" ALTER COLUMN "customerId" DROP NOT NULL;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "requesterUserId" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "requesterType" "SupportRequesterType" NOT NULL DEFAULT 'FARMER';
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "organizationId" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "assigneeId" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "escalatedToRole" VARCHAR(24);
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "escalatedAt" TIMESTAMP(3);
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "resolution" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "firstResponseAt" TIMESTAMP(3);
ALTER TABLE "SupportTicket" ADD COLUMN IF NOT EXISTS "slaDueAt" TIMESTAMP(3);

-- Existing tickets all came from the customer app: fill the requester from the customer's user.
UPDATE "SupportTicket" t
SET "requesterUserId" = c."userId"
FROM "CustomerProfile" c
WHERE t."customerId" = c."id" AND t."requesterUserId" IS NULL;

DO $$ BEGIN
  ALTER TABLE "SupportTicket"
    ADD CONSTRAINT "SupportTicket_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "SupportTicket_status_priority_updatedAt_idx" ON "SupportTicket"("status", "priority", "updatedAt");
CREATE INDEX IF NOT EXISTS "SupportTicket_assigneeId_status_idx" ON "SupportTicket"("assigneeId", "status");
CREATE INDEX IF NOT EXISTS "SupportTicket_requesterUserId_idx" ON "SupportTicket"("requesterUserId");
CREATE INDEX IF NOT EXISTS "SupportTicket_slaDueAt_idx" ON "SupportTicket"("slaDueAt");

CREATE TABLE IF NOT EXISTS "SupportTicketNote" (
  "id" TEXT NOT NULL,
  "ticketId" TEXT NOT NULL,
  "authorUserId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupportTicketNote_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SupportTicketNote_ticketId_createdAt_idx" ON "SupportTicketNote"("ticketId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "SupportTicketNote"
    ADD CONSTRAINT "SupportTicketNote_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "SupportTicketNote"
    ADD CONSTRAINT "SupportTicketNote_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lockedUntil" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lockReason" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lockedById" TEXT;
CREATE INDEX IF NOT EXISTS "User_lockedUntil_idx" ON "User"("lockedUntil") WHERE "lockedUntil" IS NOT NULL;
