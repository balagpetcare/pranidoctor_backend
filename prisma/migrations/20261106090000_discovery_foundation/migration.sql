-- Discovery foundation: provider presence, health worker profile, doctor fee/rating fields.
-- Additive and idempotent where PostgreSQL allows it; no existing data is changed.

DO $$ BEGIN
  CREATE TYPE "ProviderKind" AS ENUM ('DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- DoctorProfile: fees, rating aggregate, species focus
ALTER TABLE "DoctorProfile"
  ADD COLUMN IF NOT EXISTS "emergencyFeeBdt" DECIMAL(12,2),
  ADD COLUMN IF NOT EXISTS "onlineFeeBdt" DECIMAL(12,2),
  ADD COLUMN IF NOT EXISTS "ratingAvg" DECIMAL(3,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "ratingCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "speciesFocus" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE INDEX IF NOT EXISTS "DoctorProfile_providerStatus_acceptsOnlineConsultation_idx"
  ON "DoctorProfile"("providerStatus", "acceptsOnlineConsultation");
CREATE INDEX IF NOT EXISTS "DoctorProfile_providerStatus_acceptsEmergency_idx"
  ON "DoctorProfile"("providerStatus", "acceptsEmergency");

-- AiTechnicianProfile: rating aggregate
ALTER TABLE "AiTechnicianProfile"
  ADD COLUMN IF NOT EXISTS "ratingAvg" DECIMAL(3,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "ratingCount" INTEGER NOT NULL DEFAULT 0;

-- ProviderPresence
CREATE TABLE IF NOT EXISTS "ProviderPresence" (
  "id" TEXT NOT NULL,
  "kind" "ProviderKind" NOT NULL,
  "providerId" TEXT NOT NULL,
  "isOnline" BOOLEAN NOT NULL DEFAULT false,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProviderPresence_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProviderPresence_kind_providerId_key"
  ON "ProviderPresence"("kind", "providerId");
CREATE INDEX IF NOT EXISTS "ProviderPresence_kind_isOnline_lastSeenAt_idx"
  ON "ProviderPresence"("kind", "isOnline", "lastSeenAt");

-- HealthWorkerProfile
CREATE TABLE IF NOT EXISTS "HealthWorkerProfile" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "displayName" TEXT,
  "bio" TEXT,
  "certification" TEXT,
  "experienceYears" INTEGER,
  "serviceFeeBdt" DECIMAL(12,2),
  "profilePhotoUrl" TEXT,
  "phone" TEXT,
  "acceptsHomeVisit" BOOLEAN NOT NULL DEFAULT true,
  "servicesJson" JSONB,
  "providerStatus" "ProviderStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
  "verifiedAt" TIMESTAMP(3),
  "ratingAvg" DECIMAL(3,2) NOT NULL DEFAULT 0,
  "ratingCount" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HealthWorkerProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "HealthWorkerProfile_userId_key" ON "HealthWorkerProfile"("userId");
CREATE INDEX IF NOT EXISTS "HealthWorkerProfile_providerStatus_idx" ON "HealthWorkerProfile"("providerStatus");

CREATE TABLE IF NOT EXISTS "HealthWorkerProfileArea" (
  "id" TEXT NOT NULL,
  "healthWorkerId" TEXT NOT NULL,
  "areaId" TEXT NOT NULL,
  "priority" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HealthWorkerProfileArea_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "HealthWorkerProfileArea_healthWorkerId_areaId_key"
  ON "HealthWorkerProfileArea"("healthWorkerId", "areaId");
CREATE INDEX IF NOT EXISTS "HealthWorkerProfileArea_areaId_idx" ON "HealthWorkerProfileArea"("areaId");

DO $$ BEGIN
  ALTER TABLE "HealthWorkerProfile"
    ADD CONSTRAINT "HealthWorkerProfile_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "HealthWorkerProfileArea"
    ADD CONSTRAINT "HealthWorkerProfileArea_healthWorkerId_fkey"
    FOREIGN KEY ("healthWorkerId") REFERENCES "HealthWorkerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "HealthWorkerProfileArea"
    ADD CONSTRAINT "HealthWorkerProfileArea_areaId_fkey"
    FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Hot-path index for geographic coverage lookups (area → providers).
CREATE INDEX IF NOT EXISTS "DoctorProfileArea_doctorId_idx" ON "DoctorProfileArea"("doctorId");
CREATE INDEX IF NOT EXISTS "AiTechnicianProfileArea_aiTechnicianId_idx" ON "AiTechnicianProfileArea"("aiTechnicianId");
