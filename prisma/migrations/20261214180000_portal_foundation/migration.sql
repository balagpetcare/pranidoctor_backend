-- Portal foundation: organizations, grants, audit, disease catalog, semen tracking, aggregates.
-- Additive and idempotent.

-- Enum additions (each in its own statement; Postgres 12+ allows this inside a transaction if not used in the same tx)
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'ORG_USER';
ALTER TYPE "AuthChannel" ADD VALUE IF NOT EXISTS 'ORG_PORTAL';
ALTER TYPE "AuthAuditAction" ADD VALUE IF NOT EXISTS 'ORG_STEP_UP_SENT';
ALTER TYPE "AuthAuditAction" ADD VALUE IF NOT EXISTS 'ORG_STEP_UP_OK';
ALTER TYPE "AuthAuditAction" ADD VALUE IF NOT EXISTS 'ORG_STEP_UP_FAIL';

-- New enums
DO $$ BEGIN CREATE TYPE "OrganizationType" AS ENUM ('MEDICINE_COMPANY','SEMEN_COMPANY','REGULATOR','GOVT_AUTHORITY'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "OrganizationStatus" AS ENUM ('PENDING','ACTIVE','SUSPENDED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "OrgMemberRole" AS ENUM ('ORG_ADMIN','ORG_ANALYST','ORG_VIEWER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "DataGrantLevel" AS ENUM ('AGGREGATE','DEIDENTIFIED','IDENTIFIED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "SemenBatchStatus" AS ENUM ('PENDING_VERIFICATION','APPROVED','REJECTED','EXPIRED','WITHDRAWN'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "SemenBullStatus" AS ENUM ('PENDING_VERIFICATION','APPROVED','RETIRED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Organization
CREATE TABLE IF NOT EXISTS "Organization" (
  "id" TEXT NOT NULL, "type" "OrganizationType" NOT NULL, "status" "OrganizationStatus" NOT NULL DEFAULT 'PENDING',
  "nameBn" TEXT NOT NULL, "nameEn" TEXT NOT NULL, "shortName" TEXT, "registrationNo" TEXT,
  "contactEmail" TEXT, "contactPhone" TEXT, "address" TEXT, "vetCompanyId" TEXT, "catalogCompanyId" TEXT, "semenProviderId" TEXT,
  "featureFlags" JSONB NOT NULL DEFAULT '{}', "maxMembers" INTEGER NOT NULL DEFAULT 5,
  "verifiedAt" TIMESTAMP(3), "verifiedById" TEXT, "suspendedAt" TIMESTAMP(3), "suspendReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Organization_vetCompanyId_key" ON "Organization"("vetCompanyId");
CREATE UNIQUE INDEX IF NOT EXISTS "Organization_catalogCompanyId_key" ON "Organization"("catalogCompanyId");
CREATE UNIQUE INDEX IF NOT EXISTS "Organization_semenProviderId_key" ON "Organization"("semenProviderId");
CREATE INDEX IF NOT EXISTS "Organization_type_status_idx" ON "Organization"("type","status");

CREATE TABLE IF NOT EXISTS "OrganizationMember" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "userId" TEXT NOT NULL, "orgRole" "OrgMemberRole" NOT NULL,
  "extraPermissions" TEXT[] DEFAULT ARRAY[]::TEXT[], "deniedPermissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "isActive" BOOLEAN NOT NULL DEFAULT true, "invitedById" TEXT, "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "acceptedAt" TIMESTAMP(3), "lastLoginAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrganizationMember_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationMember_organizationId_userId_key" ON "OrganizationMember"("organizationId","userId");
CREATE INDEX IF NOT EXISTS "OrganizationMember_userId_idx" ON "OrganizationMember"("userId");

CREATE TABLE IF NOT EXISTS "OrganizationInvite" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "email" TEXT NOT NULL, "orgRole" "OrgMemberRole" NOT NULL,
  "tokenHash" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, "usedAt" TIMESTAMP(3), "invitedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrganizationInvite_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationInvite_tokenHash_key" ON "OrganizationInvite"("tokenHash");
CREATE INDEX IF NOT EXISTS "OrganizationInvite_organizationId_idx" ON "OrganizationInvite"("organizationId");
CREATE INDEX IF NOT EXISTS "OrganizationInvite_email_idx" ON "OrganizationInvite"("email");

CREATE TABLE IF NOT EXISTS "OrgLoginChallenge" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "purpose" VARCHAR(12) NOT NULL, "codeHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL, "attempts" INTEGER NOT NULL DEFAULT 0, "consumedAt" TIMESTAMP(3),
  "ipAddress" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OrgLoginChallenge_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "OrgLoginChallenge_userId_createdAt_idx" ON "OrgLoginChallenge"("userId","createdAt");

CREATE TABLE IF NOT EXISTS "DataAccessGrant" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "dataset" VARCHAR(40) NOT NULL, "level" "DataGrantLevel" NOT NULL,
  "caseRef" VARCHAR(64), "legalBasis" TEXT NOT NULL, "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "validUntil" TIMESTAMP(3), "approvedById" TEXT NOT NULL, "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3), "revokedById" TEXT, "revokeReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DataAccessGrant_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "DataAccessGrant_organizationId_dataset_level_idx" ON "DataAccessGrant"("organizationId","dataset","level");
CREATE INDEX IF NOT EXISTS "DataAccessGrant_validUntil_idx" ON "DataAccessGrant"("validUntil");

CREATE TABLE IF NOT EXISTS "AdminAuditEvent" (
  "id" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "actorUserId" TEXT NOT NULL,
  "actorRole" VARCHAR(24) NOT NULL, "action" VARCHAR(64) NOT NULL, "targetType" VARCHAR(40) NOT NULL, "targetId" TEXT,
  "organizationId" TEXT, "reason" TEXT, "beforeJson" JSONB, "afterJson" JSONB, "ipAddress" TEXT, "userAgent" TEXT, "requestId" TEXT,
  CONSTRAINT "AdminAuditEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AdminAuditEvent_actorUserId_createdAt_idx" ON "AdminAuditEvent"("actorUserId","createdAt");
CREATE INDEX IF NOT EXISTS "AdminAuditEvent_targetType_targetId_idx" ON "AdminAuditEvent"("targetType","targetId");
CREATE INDEX IF NOT EXISTS "AdminAuditEvent_action_createdAt_idx" ON "AdminAuditEvent"("action","createdAt");
CREATE INDEX IF NOT EXISTS "AdminAuditEvent_organizationId_createdAt_idx" ON "AdminAuditEvent"("organizationId","createdAt");

CREATE TABLE IF NOT EXISTS "PortalAccessEvent" (
  "id" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL, "kind" VARCHAR(12) NOT NULL, "dataset" VARCHAR(40) NOT NULL, "filtersJson" JSONB,
  "rowCount" INTEGER, "grantId" TEXT, "caseRef" VARCHAR(64), "ipAddress" TEXT, "requestId" TEXT,
  CONSTRAINT "PortalAccessEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PortalAccessEvent_organizationId_createdAt_idx" ON "PortalAccessEvent"("organizationId","createdAt");
CREATE INDEX IF NOT EXISTS "PortalAccessEvent_userId_kind_createdAt_idx" ON "PortalAccessEvent"("userId","kind","createdAt");

CREATE TABLE IF NOT EXISTS "DiseaseCatalog" (
  "id" TEXT NOT NULL, "code" VARCHAR(40) NOT NULL, "nameBn" TEXT NOT NULL, "nameEn" TEXT NOT NULL,
  "speciesGroups" TEXT[] DEFAULT ARRAY[]::TEXT[], "isNotifiable" BOOLEAN NOT NULL DEFAULT false,
  "category" VARCHAR(24) NOT NULL DEFAULT 'OTHER', "isActive" BOOLEAN NOT NULL DEFAULT true,
  "verifiedAt" TIMESTAMP(3), "verifiedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DiseaseCatalog_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DiseaseCatalog_code_key" ON "DiseaseCatalog"("code");
CREATE INDEX IF NOT EXISTS "DiseaseCatalog_isActive_category_idx" ON "DiseaseCatalog"("isActive","category");

CREATE TABLE IF NOT EXISTS "UnmatchedTerm" (
  "id" TEXT NOT NULL, "kind" VARCHAR(12) NOT NULL, "normalizedText" VARCHAR(160) NOT NULL, "sampleText" VARCHAR(160) NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 1, "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "status" VARCHAR(20) NOT NULL DEFAULT 'NEW',
  "mappedToId" TEXT, "note" TEXT, "reviewedById" TEXT, "reviewedAt" TIMESTAMP(3),
  CONSTRAINT "UnmatchedTerm_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "UnmatchedTerm_kind_normalizedText_key" ON "UnmatchedTerm"("kind","normalizedText");
CREATE INDEX IF NOT EXISTS "UnmatchedTerm_kind_status_count_idx" ON "UnmatchedTerm"("kind","status","count");

CREATE TABLE IF NOT EXISTS "SemenBull" (
  "id" TEXT NOT NULL, "semenProviderId" TEXT NOT NULL, "code" VARCHAR(64) NOT NULL, "name" TEXT, "breedId" TEXT,
  "birthDate" TIMESTAMP(3), "pedigreeJson" JSONB, "healthCertFileIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "status" "SemenBullStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION', "verifiedAt" TIMESTAMP(3), "verifiedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SemenBull_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SemenBull_semenProviderId_code_key" ON "SemenBull"("semenProviderId","code");
CREATE INDEX IF NOT EXISTS "SemenBull_status_idx" ON "SemenBull"("status");

CREATE TABLE IF NOT EXISTS "SemenBatch" (
  "id" TEXT NOT NULL, "semenProviderId" TEXT NOT NULL, "bullId" TEXT, "batchNo" VARCHAR(64) NOT NULL,
  "producedOn" TIMESTAMP(3), "expiresOn" TIMESTAMP(3), "strawsTotal" INTEGER, "motilityPostThaw" DOUBLE PRECISION,
  "storageNote" TEXT, "status" "SemenBatchStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
  "origin" VARCHAR(24) NOT NULL DEFAULT 'COMPANY', "reportedByUserId" TEXT, "verifiedAt" TIMESTAMP(3), "verifiedById" TEXT,
  "rejectReason" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SemenBatch_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SemenBatch_semenProviderId_batchNo_key" ON "SemenBatch"("semenProviderId","batchNo");
CREATE INDEX IF NOT EXISTS "SemenBatch_status_idx" ON "SemenBatch"("status");
CREATE INDEX IF NOT EXISTS "SemenBatch_bullId_idx" ON "SemenBatch"("bullId");

-- Existing tables
ALTER TABLE "AiServiceRecord"
  ADD COLUMN IF NOT EXISTS "semenProviderId" TEXT, ADD COLUMN IF NOT EXISTS "semenBatchId" TEXT,
  ADD COLUMN IF NOT EXISTS "semenBullId" TEXT, ADD COLUMN IF NOT EXISTS "strawId" TEXT, ADD COLUMN IF NOT EXISTS "strawCount" INTEGER;
CREATE INDEX IF NOT EXISTS "AiServiceRecord_semenProviderId_idx" ON "AiServiceRecord"("semenProviderId");
CREATE INDEX IF NOT EXISTS "AiServiceRecord_semenBatchId_idx" ON "AiServiceRecord"("semenBatchId");

ALTER TABLE "TechnicianSemenInventory" ADD COLUMN IF NOT EXISTS "semenBatchId" TEXT;
CREATE INDEX IF NOT EXISTS "TechnicianSemenInventory_semenBatchId_idx" ON "TechnicianSemenInventory"("semenBatchId");

CREATE TABLE IF NOT EXISTS "AiPregnancyCheck" (
  "id" TEXT NOT NULL, "aiServiceRecordId" TEXT NOT NULL, "checkedOn" TIMESTAMP(3) NOT NULL, "result" VARCHAR(16) NOT NULL,
  "checkedBy" VARCHAR(16) NOT NULL, "note" TEXT, "recordedByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiPregnancyCheck_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AiPregnancyCheck_aiServiceRecordId_checkedOn_idx" ON "AiPregnancyCheck"("aiServiceRecordId","checkedOn");

-- Aggregates
CREATE TABLE IF NOT EXISTS "AggMedicineUsage" (
  "id" TEXT NOT NULL, "periodMonth" VARCHAR(7) NOT NULL, "upazilaKey" VARCHAR(64) NOT NULL, "speciesGroup" VARCHAR(24) NOT NULL,
  "brandId" VARCHAR(64) NOT NULL, "isCatalog" BOOLEAN NOT NULL, "prescriptionCount" INTEGER NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AggMedicineUsage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AggMedicineUsage_key" ON "AggMedicineUsage"("periodMonth","upazilaKey","speciesGroup","brandId");
CREATE INDEX IF NOT EXISTS "AggMedicineUsage_brandId_periodMonth_idx" ON "AggMedicineUsage"("brandId","periodMonth");

CREATE TABLE IF NOT EXISTS "AggSemenUsage" (
  "id" TEXT NOT NULL, "periodMonth" VARCHAR(7) NOT NULL, "upazilaKey" VARCHAR(64) NOT NULL, "breedKey" VARCHAR(64) NOT NULL,
  "providerId" VARCHAR(64) NOT NULL, "bullId" VARCHAR(64) NOT NULL, "verifiedServiceCount" INTEGER NOT NULL,
  "pendingServiceCount" INTEGER NOT NULL, "confirmedPregnancyCount" INTEGER NOT NULL, "notPregnantCount" INTEGER NOT NULL,
  "unknownResultCount" INTEGER NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AggSemenUsage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AggSemenUsage_key" ON "AggSemenUsage"("periodMonth","upazilaKey","breedKey","providerId","bullId");
CREATE INDEX IF NOT EXISTS "AggSemenUsage_providerId_periodMonth_idx" ON "AggSemenUsage"("providerId","periodMonth");

CREATE TABLE IF NOT EXISTS "AggDiseaseDx" (
  "id" TEXT NOT NULL, "weekStart" VARCHAR(10) NOT NULL, "upazilaKey" VARCHAR(64) NOT NULL, "speciesGroup" VARCHAR(24) NOT NULL,
  "diseaseCode" VARCHAR(40) NOT NULL, "certainty" VARCHAR(12) NOT NULL, "isCatalog" BOOLEAN NOT NULL, "caseCount" INTEGER NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AggDiseaseDx_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "AggDiseaseDx_key" ON "AggDiseaseDx"("weekStart","upazilaKey","speciesGroup","diseaseCode","certainty");
CREATE INDEX IF NOT EXISTS "AggDiseaseDx_diseaseCode_weekStart_idx" ON "AggDiseaseDx"("diseaseCode","weekStart");

-- Foreign keys (guarded)
DO $$ BEGIN ALTER TABLE "Organization" ADD CONSTRAINT "Organization_vetCompanyId_fkey" FOREIGN KEY ("vetCompanyId") REFERENCES "vet_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "Organization" ADD CONSTRAINT "Organization_catalogCompanyId_fkey" FOREIGN KEY ("catalogCompanyId") REFERENCES "CatalogMedicineCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "Organization" ADD CONSTRAINT "Organization_semenProviderId_fkey" FOREIGN KEY ("semenProviderId") REFERENCES "SemenProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "OrganizationInvite" ADD CONSTRAINT "OrganizationInvite_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "DataAccessGrant" ADD CONSTRAINT "DataAccessGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "SemenBull" ADD CONSTRAINT "SemenBull_semenProviderId_fkey" FOREIGN KEY ("semenProviderId") REFERENCES "SemenProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "SemenBatch" ADD CONSTRAINT "SemenBatch_semenProviderId_fkey" FOREIGN KEY ("semenProviderId") REFERENCES "SemenProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "SemenBatch" ADD CONSTRAINT "SemenBatch_bullId_fkey" FOREIGN KEY ("bullId") REFERENCES "SemenBull"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "AiServiceRecord" ADD CONSTRAINT "AiServiceRecord_semenProviderId_fkey" FOREIGN KEY ("semenProviderId") REFERENCES "SemenProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "AiServiceRecord" ADD CONSTRAINT "AiServiceRecord_semenBatchId_fkey" FOREIGN KEY ("semenBatchId") REFERENCES "SemenBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "TechnicianSemenInventory" ADD CONSTRAINT "TechnicianSemenInventory_semenBatchId_fkey" FOREIGN KEY ("semenBatchId") REFERENCES "SemenBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "AiPregnancyCheck" ADD CONSTRAINT "AiPregnancyCheck_aiServiceRecordId_fkey" FOREIGN KEY ("aiServiceRecordId") REFERENCES "AiServiceRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
