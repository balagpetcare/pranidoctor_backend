-- Semen company portal — core (P1/P2 foundations).
--
-- Additive only. The local role cannot create the shadow database that `prisma migrate dev` needs
-- (P3014: permission denied to create database), so this file was produced with
--   npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
-- after editing schema.prisma, then extended by hand with the CHECK constraints and the append-only
-- trigger that Prisma does not model. Applied with `prisma db execute` + `prisma migrate resolve --applied`.

-- ── Company central stock ────────────────────────────────────────────────────────────────────────
CREATE TYPE "CompanyStockMovementType" AS ENUM ('PRODUCED', 'ISSUED_TO_TECHNICIAN', 'RECEIVED_BACK', 'CORRECTION', 'WRITEOFF_EXPIRED', 'WRITEOFF_DAMAGED');

CREATE TABLE "CompanyBatchStock" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CompanyBatchStock_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CompanyStockMovement" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "stockId" TEXT,
    "type" "CompanyStockMovementType" NOT NULL,
    "quantityDelta" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "actorRole" VARCHAR(32) NOT NULL,
    "referenceType" VARCHAR(48),
    "referenceId" VARCHAR(96),
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyStockMovement_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CompanyBatchStock_organizationId_idx" ON "CompanyBatchStock"("organizationId");
CREATE INDEX "CompanyBatchStock_batchId_idx" ON "CompanyBatchStock"("batchId");
CREATE UNIQUE INDEX "CompanyBatchStock_organizationId_batchId_key" ON "CompanyBatchStock"("organizationId", "batchId");
CREATE UNIQUE INDEX "CompanyStockMovement_idempotencyKey_key" ON "CompanyStockMovement"("idempotencyKey");
CREATE INDEX "CompanyStockMovement_organizationId_createdAt_idx" ON "CompanyStockMovement"("organizationId", "createdAt");
CREATE INDEX "CompanyStockMovement_batchId_createdAt_idx" ON "CompanyStockMovement"("batchId", "createdAt");
CREATE INDEX "CompanyStockMovement_referenceType_referenceId_idx" ON "CompanyStockMovement"("referenceType", "referenceId");

ALTER TABLE "CompanyBatchStock" ADD CONSTRAINT "CompanyBatchStock_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CompanyBatchStock" ADD CONSTRAINT "CompanyBatchStock_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "SemenBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CompanyStockMovement" ADD CONSTRAINT "CompanyStockMovement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CompanyStockMovement" ADD CONSTRAINT "CompanyStockMovement_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "SemenBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CompanyStockMovement" ADD CONSTRAINT "CompanyStockMovement_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "CompanyBatchStock"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Balances can never go negative, and the ledger line must agree with its own type's sign.
ALTER TABLE "CompanyBatchStock"
  ADD CONSTRAINT "CompanyBatchStock_balance_nonnegative_chk" CHECK ("balance" >= 0);

ALTER TABLE "CompanyStockMovement"
  ADD CONSTRAINT "CompanyStockMovement_balanceAfter_nonnegative_chk" CHECK ("balanceAfter" >= 0),
  ADD CONSTRAINT "CompanyStockMovement_quantity_by_type_chk" CHECK (
    ("type" IN ('PRODUCED', 'RECEIVED_BACK') AND "quantityDelta" >= 0)
    OR ("type" IN ('ISSUED_TO_TECHNICIAN', 'WRITEOFF_EXPIRED', 'WRITEOFF_DAMAGED') AND "quantityDelta" <= 0)
    OR ("type" = 'CORRECTION' AND "quantityDelta" <> 0)
  );

-- Append-only: an UPDATE or DELETE on the ledger is a bug, never an edit.
CREATE OR REPLACE FUNCTION "reject_company_stock_movement_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CompanyStockMovement is append-only; % is prohibited', TG_OP
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "CompanyStockMovement_append_only"
BEFORE UPDATE OR DELETE ON "CompanyStockMovement"
FOR EACH ROW EXECUTE FUNCTION "reject_company_stock_movement_mutation"();

-- ── Per-organisation module switches ─────────────────────────────────────────────────────────────
CREATE TYPE "OrganizationModule" AS ENUM ('BULLS', 'BATCHES', 'CENTRAL_STOCK', 'TECHNICIANS', 'LIVE_USAGE', 'ALERTS', 'EXPORT');

CREATE TABLE "OrganizationModuleFlag" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "module" "OrganizationModule" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OrganizationModuleFlag_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OrganizationModuleFlag_organizationId_enabled_idx" ON "OrganizationModuleFlag"("organizationId", "enabled");
CREATE UNIQUE INDEX "OrganizationModuleFlag_organizationId_module_key" ON "OrganizationModuleFlag"("organizationId", "module");
ALTER TABLE "OrganizationModuleFlag" ADD CONSTRAINT "OrganizationModuleFlag_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Permission ceiling and member preset ─────────────────────────────────────────────────────────
-- Empty array means "no ceiling", so existing organisations keep exactly the access they have today.
ALTER TABLE "Organization" ADD COLUMN "permissionCeiling" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "OrganizationMember" ADD COLUMN "preset" VARCHAR(32);

-- ── Change-request review metadata ───────────────────────────────────────────────────────────────
ALTER TABLE "SemenChangeRequest"
  ADD COLUMN "beforeJson" JSONB,
  ADD COLUMN "requestedByUserId" TEXT,
  ADD COLUMN "reviewKind" VARCHAR(16) NOT NULL DEFAULT 'UPDATE';

CREATE INDEX "SemenChangeRequest_status_createdAt_idx" ON "SemenChangeRequest"("status", "createdAt");
