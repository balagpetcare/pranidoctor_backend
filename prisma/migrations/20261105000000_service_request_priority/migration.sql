-- CreateEnum
CREATE TYPE "RequestPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'EMERGENCY');

-- AlterTable
ALTER TABLE "ServiceRequest" ADD COLUMN "priority" "RequestPriority";

-- Backfill from isEmergency before enforcing NOT NULL
UPDATE "ServiceRequest" SET "priority" = 'EMERGENCY' WHERE "isEmergency" = true;

ALTER TABLE "ServiceRequest" ALTER COLUMN "priority" SET NOT NULL,
                              ALTER COLUMN "priority" SET DEFAULT 'NORMAL';

-- CreateIndex
CREATE INDEX "ServiceRequest_priority_idx" ON "ServiceRequest"("priority");
