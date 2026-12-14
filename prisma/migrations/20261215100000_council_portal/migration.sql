CREATE TABLE IF NOT EXISTS "CouncilRegistryEntry" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "licenseNumber" VARCHAR(64) NOT NULL,
  "submittedName" VARCHAR(160),
  "matchedDoctorId" TEXT,
  "matchStatus" VARCHAR(16) NOT NULL DEFAULT 'NOT_FOUND',
  "recommendedStatus" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  "note" TEXT,
  "submittedById" TEXT NOT NULL,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CouncilRegistryEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CouncilRegistryEntry_organizationId_matchStatus_idx" ON "CouncilRegistryEntry"("organizationId", "matchStatus");
CREATE INDEX IF NOT EXISTS "CouncilRegistryEntry_licenseNumber_idx" ON "CouncilRegistryEntry"("licenseNumber");
CREATE TABLE IF NOT EXISTS "CouncilCase" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "doctorId" TEXT,
  "licenseNumber" VARCHAR(64),
  "status" VARCHAR(24) NOT NULL DEFAULT 'OPEN',
  "recommendation" VARCHAR(24),
  "noticeText" TEXT,
  "responseText" TEXT,
  "decisionNote" TEXT,
  "createdById" TEXT NOT NULL,
  "reviewedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CouncilCase_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CouncilCase_organizationId_status_idx" ON "CouncilCase"("organizationId", "status");
CREATE INDEX IF NOT EXISTS "CouncilCase_doctorId_idx" ON "CouncilCase"("doctorId");
