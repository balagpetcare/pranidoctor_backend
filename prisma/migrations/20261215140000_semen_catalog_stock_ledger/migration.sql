-- Additive semen catalog and stock ledger migration.
-- Generated manually after `prisma migrate dev --create-only` could not create a shadow
-- database on the local role (P3014: permission denied to create database). Reviewed against
-- the Prisma schema and the local database before application.

CREATE TYPE "SemenStockMovementType" AS ENUM ('OPENING_BALANCE', 'RECEIVED', 'RESERVED', 'RELEASED', 'USED', 'CORRECTION', 'EXPIRED_WRITEOFF', 'TRANSFER');
CREATE TYPE "SemenStockAlertKind" AS ENUM ('TECH_LOW_STOCK', 'TECH_EXPIRY', 'COMPANY_BATCH_LOW', 'COMPANY_DEMAND_SIGNAL');
CREATE TYPE "SemenStockAlertState" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');
CREATE TYPE "SemenChangeTargetType" AS ENUM ('BULL', 'BATCH', 'STOCK');
CREATE TYPE "SemenChangeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

ALTER TYPE "SemenBullStatus" ADD VALUE 'NTRC_RECORD';

ALTER TABLE "SemenBull"
  ADD COLUMN "nationalRegistrationNo" VARCHAR(96),
  ADD COLUMN "ownBullId" VARCHAR(96),
  ADD COLUMN "breedMixJson" JSONB,
  ADD COLUMN "sireId" VARCHAR(96),
  ADD COLUMN "sireBreed" VARCHAR(96),
  ADD COLUMN "damId" VARCHAR(96),
  ADD COLUMN "grandsireId" VARCHAR(96),
  ADD COLUMN "damDailyMilkLitres" DOUBLE PRECISION,
  ADD COLUMN "damTotalMilkLitres" DOUBLE PRECISION,
  ADD COLUMN "certificationDate" TIMESTAMP(3),
  ADD COLUMN "certifyingBody" VARCHAR(16),
  ADD COLUMN "catalogOrigin" VARCHAR(32),
  ADD COLUMN "provenanceJson" JSONB,
  ADD COLUMN "mediaRightsStatus" VARCHAR(40),
  ADD COLUMN "needsHumanReview" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "SemenBatch"
  ADD COLUMN "strawsAvailable" INTEGER,
  ADD COLUMN "lowStockThreshold" INTEGER,
  ADD COLUMN "lastLowStockAlertAt" TIMESTAMP(3);

CREATE TABLE "SemenStockMovement" (
  "id" TEXT NOT NULL,
  "inventoryId" TEXT,
  "batchId" TEXT,
  "type" "SemenStockMovementType" NOT NULL,
  "quantityDelta" INTEGER NOT NULL,
  "balanceAfter" INTEGER NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "actorRole" VARCHAR(32) NOT NULL,
  "referenceType" VARCHAR(48),
  "referenceId" VARCHAR(96),
  "idempotencyKey" VARCHAR(128) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SemenStockMovement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SemenStockAlert" (
  "id" TEXT NOT NULL,
  "kind" "SemenStockAlertKind" NOT NULL,
  "targetUserId" TEXT,
  "organizationId" TEXT,
  "subject" VARCHAR(160) NOT NULL,
  "state" "SemenStockAlertState" NOT NULL DEFAULT 'OPEN',
  "dedupeKey" VARCHAR(192) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  CONSTRAINT "SemenStockAlert_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SemenChangeRequest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "targetType" "SemenChangeTargetType" NOT NULL,
  "targetId" VARCHAR(96) NOT NULL,
  "proposedJson" JSONB NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "status" "SemenChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedById" TEXT,
  "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "reviewedAt" TIMESTAMP(3),
  CONSTRAINT "SemenChangeRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SemenStockMovement_idempotencyKey_key" ON "SemenStockMovement" ("idempotencyKey");
CREATE INDEX "SemenStockMovement_inventoryId_createdAt_idx" ON "SemenStockMovement" ("inventoryId", "createdAt");
CREATE INDEX "SemenStockMovement_batchId_createdAt_idx" ON "SemenStockMovement" ("batchId", "createdAt");
CREATE INDEX "SemenStockMovement_referenceType_referenceId_idx" ON "SemenStockMovement" ("referenceType", "referenceId");
CREATE UNIQUE INDEX "SemenStockAlert_dedupeKey_key" ON "SemenStockAlert" ("dedupeKey");
CREATE INDEX "SemenStockAlert_targetUserId_state_createdAt_idx" ON "SemenStockAlert" ("targetUserId", "state", "createdAt");
CREATE INDEX "SemenStockAlert_organizationId_state_createdAt_idx" ON "SemenStockAlert" ("organizationId", "state", "createdAt");
CREATE INDEX "SemenChangeRequest_organizationId_status_createdAt_idx" ON "SemenChangeRequest" ("organizationId", "status", "createdAt");
CREATE INDEX "SemenChangeRequest_targetType_targetId_status_idx" ON "SemenChangeRequest" ("targetType", "targetId", "status");
CREATE INDEX "SemenBull_semenProviderId_nationalRegistrationNo_idx" ON "SemenBull" ("semenProviderId", "nationalRegistrationNo");
CREATE INDEX "SemenBull_needsHumanReview_idx" ON "SemenBull" ("needsHumanReview");

ALTER TABLE "SemenStockMovement" ADD CONSTRAINT "SemenStockMovement_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "TechnicianSemenInventory" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SemenStockMovement" ADD CONSTRAINT "SemenStockMovement_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "SemenBatch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SemenStockAlert" ADD CONSTRAINT "SemenStockAlert_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SemenChangeRequest" ADD CONSTRAINT "SemenChangeRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
