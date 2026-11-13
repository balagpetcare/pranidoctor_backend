-- Vaccination engine, Phase 1 (additive only): groups, disease catalog (names only), flocks.
-- No clinical schedule data lives here.

-- CreateEnum
CREATE TYPE "VaccinationUnit" AS ENUM ('ANIMAL', 'FLOCK');

-- CreateEnum
CREATE TYPE "VaccinationCatalogStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "FlockStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- CreateTable
CREATE TABLE "VaccinationGroup" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(48) NOT NULL,
  "speciesCode" VARCHAR(24) NOT NULL,
  "unit" "VaccinationUnit" NOT NULL,
  "nameBn" TEXT NOT NULL,
  "nameEn" TEXT NOT NULL,
  "descriptionBn" TEXT,
  "farmTypeCode" VARCHAR(64),
  "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccinationGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineDisease" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(32) NOT NULL,
  "nameBn" TEXT NOT NULL,
  "nameEn" TEXT NOT NULL,
  "aliases" TEXT[],
  "notesBn" TEXT,
  "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccineDisease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccinationGroupDisease" (
  "id" TEXT NOT NULL,
  "groupId" TEXT NOT NULL,
  "diseaseId" TEXT NOT NULL,
  "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "notesBn" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "VaccinationGroupDisease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Flock" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "farmId" TEXT,
  "groupId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "placementDate" DATE NOT NULL,
  "ageAtPlacementDays" INTEGER NOT NULL,
  "status" "FlockStatus" NOT NULL DEFAULT 'ACTIVE',
  "closedAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "Flock_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Flock_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "Flock_age_nonnegative" CHECK ("ageAtPlacementDays" >= 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "VaccinationGroup_code_key" ON "VaccinationGroup"("code");
CREATE INDEX "VaccinationGroup_speciesCode_status_idx" ON "VaccinationGroup"("speciesCode", "status");
CREATE INDEX "VaccinationGroup_status_sortOrder_idx" ON "VaccinationGroup"("status", "sortOrder");
CREATE UNIQUE INDEX "VaccineDisease_code_key" ON "VaccineDisease"("code");
CREATE INDEX "VaccineDisease_status_sortOrder_idx" ON "VaccineDisease"("status", "sortOrder");
CREATE UNIQUE INDEX "VaccinationGroupDisease_groupId_diseaseId_key" ON "VaccinationGroupDisease"("groupId", "diseaseId");
CREATE INDEX "VaccinationGroupDisease_diseaseId_idx" ON "VaccinationGroupDisease"("diseaseId");
CREATE INDEX "VaccinationGroupDisease_groupId_status_idx" ON "VaccinationGroupDisease"("groupId", "status");
CREATE INDEX "Flock_customerId_status_idx" ON "Flock"("customerId", "status");
CREATE INDEX "Flock_farmId_idx" ON "Flock"("farmId");
CREATE INDEX "Flock_groupId_idx" ON "Flock"("groupId");
CREATE INDEX "Flock_deletedAt_idx" ON "Flock"("deletedAt");

-- AddForeignKey
ALTER TABLE "VaccinationGroupDisease" ADD CONSTRAINT "VaccinationGroupDisease_groupId_fkey"
  FOREIGN KEY ("groupId") REFERENCES "VaccinationGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VaccinationGroupDisease" ADD CONSTRAINT "VaccinationGroupDisease_diseaseId_fkey"
  FOREIGN KEY ("diseaseId") REFERENCES "VaccineDisease"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Flock" ADD CONSTRAINT "Flock_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Flock" ADD CONSTRAINT "Flock_farmId_fkey"
  FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Flock" ADD CONSTRAINT "Flock_groupId_fkey"
  FOREIGN KEY ("groupId") REFERENCES "VaccinationGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
