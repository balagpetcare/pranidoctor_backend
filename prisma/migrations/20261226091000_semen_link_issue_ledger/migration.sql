-- Semen company portal — technician links and stock issues.
--
-- Additive only, same local build path as `20261226090000_semen_company_portal_core`: the local role cannot
-- create the shadow database `prisma migrate dev` needs (P3014), so the column list was produced with
-- `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` and extended here
-- with the constraints Prisma does not model. Applied with `prisma db execute` + `prisma migrate resolve`.

CREATE TYPE "CompanyLinkStatus" AS ENUM ('INVITED', 'ACTIVE', 'ENDED');
CREATE TYPE "StockIssueStatus" AS ENUM ('IN_TRANSIT', 'CONFIRMED', 'DISPUTED', 'CANCELLED');

CREATE TABLE "CompanyTechnicianLink" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "aiTechnicianId" TEXT NOT NULL,
    "status" "CompanyLinkStatus" NOT NULL DEFAULT 'INVITED',
    "invitedById" TEXT NOT NULL,
    "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endedBy" TEXT,
    "endReason" VARCHAR(300),
    "internalCode" VARCHAR(40),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyTechnicianLink_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StockIssue" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "quantityIssued" INTEGER NOT NULL,
    "status" "StockIssueStatus" NOT NULL DEFAULT 'IN_TRANSIT',
    "quantityConfirmed" INTEGER,
    "issuedBy" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "disputeReason" VARCHAR(300),
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "note" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockIssue_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CompanyTechnicianLink_organizationId_aiTechnicianId_live_key"
  ON "CompanyTechnicianLink"("organizationId", "aiTechnicianId") WHERE "endedAt" IS NULL;
CREATE INDEX "CompanyTechnicianLink_organizationId_status_idx" ON "CompanyTechnicianLink"("organizationId", "status");
CREATE INDEX "CompanyTechnicianLink_aiTechnicianId_status_idx" ON "CompanyTechnicianLink"("aiTechnicianId", "status");
CREATE INDEX "CompanyTechnicianLink_status_createdAt_idx" ON "CompanyTechnicianLink"("status", "createdAt");

CREATE UNIQUE INDEX "StockIssue_idempotencyKey_key" ON "StockIssue"("idempotencyKey");
CREATE INDEX "StockIssue_organizationId_status_createdAt_idx" ON "StockIssue"("organizationId", "status", "createdAt");
CREATE INDEX "StockIssue_linkId_status_idx" ON "StockIssue"("linkId", "status");
CREATE INDEX "StockIssue_batchId_idx" ON "StockIssue"("batchId");

ALTER TABLE "CompanyTechnicianLink" ADD CONSTRAINT "CompanyTechnicianLink_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CompanyTechnicianLink" ADD CONSTRAINT "CompanyTechnicianLink_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockIssue" ADD CONSTRAINT "StockIssue_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockIssue" ADD CONSTRAINT "StockIssue_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "CompanyTechnicianLink"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockIssue" ADD CONSTRAINT "StockIssue_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "SemenBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A link either has an end time or it is live; the partial unique index above relies on this.
ALTER TABLE "CompanyTechnicianLink"
  ADD CONSTRAINT "CompanyTechnicianLink_ended_consistency_chk" CHECK (
    ("status" = 'ENDED' AND "endedAt" IS NOT NULL)
    OR ("status" <> 'ENDED' AND "endedAt" IS NULL)
  ),
  ADD CONSTRAINT "CompanyTechnicianLink_accepted_consistency_chk" CHECK (
    ("status" <> 'ACTIVE') OR ("acceptedAt" IS NOT NULL)
  );

-- Issued straws are a positive count; a confirmation is a count, never a negative one.
ALTER TABLE "StockIssue"
  ADD CONSTRAINT "StockIssue_quantityIssued_positive_chk" CHECK ("quantityIssued" > 0),
  ADD CONSTRAINT "StockIssue_quantityConfirmed_nonnegative_chk" CHECK ("quantityConfirmed" IS NULL OR "quantityConfirmed" >= 0),
  ADD CONSTRAINT "StockIssue_confirmed_requires_status_chk" CHECK (
    ("status" NOT IN ('CONFIRMED', 'DISPUTED'))
    OR ("quantityConfirmed" IS NOT NULL AND "confirmedAt" IS NOT NULL)
  );
