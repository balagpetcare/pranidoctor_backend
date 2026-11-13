-- Feed formulation engine core: versioned requirement sets, main price table with
-- admin-approved change requests, price audit, and the farmer's active ration plan.
-- Additive only. No existing table is altered.

-- CreateEnum
CREATE TYPE "FeedRequirementSetStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN');
CREATE TYPE "FeedPriceProposerKind" AS ENUM ('FARMER', 'VENDOR');
CREATE TYPE "FeedPriceChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "FeedPriceAuditSource" AS ENUM ('ADMIN_DIRECT', 'APPROVED_REQUEST');
CREATE TYPE "FeedRationPlanStatus" AS ENUM ('ACTIVE', 'SUPERSEDED', 'CANCELLED');

-- CreateTable
CREATE TABLE "FeedRequirementSet" (
  "id" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "status" "FeedRequirementSetStatus" NOT NULL DEFAULT 'DRAFT',
  "coefficients" JSONB NOT NULL,
  "sourceNote" TEXT,
  "authorUserId" TEXT,
  "reviewerUserId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "activatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeedRequirementSet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FeedPriceMain" (
  "id" TEXT NOT NULL,
  "ingredientCode" VARCHAR(96) NOT NULL,
  "regionKey" VARCHAR(64) NOT NULL DEFAULT '',
  "priceBdtPerKg" DECIMAL(10,2) NOT NULL,
  "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeedPriceMain_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FeedPriceChangeRequest" (
  "id" TEXT NOT NULL,
  "ingredientCode" VARCHAR(96) NOT NULL,
  "regionKey" VARCHAR(64) NOT NULL DEFAULT '',
  "proposerKind" "FeedPriceProposerKind" NOT NULL,
  "proposerUserId" TEXT NOT NULL,
  "proposedPriceBdtPerKg" DECIMAL(10,2) NOT NULL,
  "note" TEXT,
  "status" "FeedPriceChangeStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedByUserId" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeedPriceChangeRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FeedPriceAudit" (
  "id" TEXT NOT NULL,
  "ingredientCode" VARCHAR(96) NOT NULL,
  "regionKey" VARCHAR(64) NOT NULL DEFAULT '',
  "oldPriceBdtPerKg" DECIMAL(10,2),
  "newPriceBdtPerKg" DECIMAL(10,2) NOT NULL,
  "source" "FeedPriceAuditSource" NOT NULL,
  "requestId" TEXT,
  "changedByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FeedPriceAudit_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FeedRationPlan" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "livestockId" TEXT,
  "requirementSetId" TEXT NOT NULL,
  "status" "FeedRationPlanStatus" NOT NULL DEFAULT 'ACTIVE',
  "input" JSONB NOT NULL,
  "requirement" JSONB NOT NULL,
  "selectedTier" VARCHAR(16) NOT NULL,
  "recommendedTier" VARCHAR(16),
  "ration" JSONB NOT NULL,
  "costBdtPerDay" DECIMAL(10,2) NOT NULL,
  "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "validUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeedRationPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FeedRequirementSet_versionNo_key" ON "FeedRequirementSet"("versionNo");
CREATE INDEX "FeedRequirementSet_status_idx" ON "FeedRequirementSet"("status");
-- At most one ACTIVE requirement set at any time (not expressible in Prisma schema).
CREATE UNIQUE INDEX "FeedRequirementSet_single_active_idx" ON "FeedRequirementSet"("status") WHERE "status" = 'ACTIVE';

CREATE UNIQUE INDEX "FeedPriceMain_ingredientCode_regionKey_key" ON "FeedPriceMain"("ingredientCode", "regionKey");
CREATE INDEX "FeedPriceMain_ingredientCode_idx" ON "FeedPriceMain"("ingredientCode");

CREATE INDEX "FeedPriceChangeRequest_status_createdAt_idx" ON "FeedPriceChangeRequest"("status", "createdAt");
CREATE INDEX "FeedPriceChangeRequest_ingredientCode_regionKey_idx" ON "FeedPriceChangeRequest"("ingredientCode", "regionKey");

CREATE INDEX "FeedPriceAudit_ingredientCode_createdAt_idx" ON "FeedPriceAudit"("ingredientCode", "createdAt");

CREATE INDEX "FeedRationPlan_customerId_status_idx" ON "FeedRationPlan"("customerId", "status");
CREATE INDEX "FeedRationPlan_livestockId_status_idx" ON "FeedRationPlan"("livestockId", "status");
-- One ACTIVE plan per animal.
CREATE UNIQUE INDEX "FeedRationPlan_one_active_per_livestock_idx" ON "FeedRationPlan"("livestockId") WHERE "status" = 'ACTIVE' AND "livestockId" IS NOT NULL;

-- AddForeignKey
ALTER TABLE "FeedRationPlan" ADD CONSTRAINT "FeedRationPlan_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeedRationPlan" ADD CONSTRAINT "FeedRationPlan_livestockId_fkey" FOREIGN KEY ("livestockId") REFERENCES "Livestock"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FeedRationPlan" ADD CONSTRAINT "FeedRationPlan_requirementSetId_fkey" FOREIGN KEY ("requirementSetId") REFERENCES "FeedRequirementSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
