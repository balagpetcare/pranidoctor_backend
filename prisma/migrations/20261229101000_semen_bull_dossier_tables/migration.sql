-- Enterprise bull dossier (2/2) — dossier columns, media/progeny/timeline tables, public hero.
--
-- Everything here is additive and nullable (or defaulted), so the 200-migration chain applies to a live database
-- without a backfill and every existing bull keeps rendering exactly as it does today.

-- AlterTable
ALTER TABLE "PublicBullListing" ADD COLUMN "heroFileId" TEXT;

-- AlterTable
ALTER TABLE "SemenBull" ADD COLUMN     "birthWeightKg" DOUBLE PRECISION,
ADD COLUMN     "bloodline" VARCHAR(160),
ADD COLUMN     "bodyConditionScore" DOUBLE PRECISION,
ADD COLUMN     "bodyLengthCm" DOUBLE PRECISION,
ADD COLUMN     "colorMarkings" VARCHAR(160),
ADD COLUMN     "conceptionRatePercent" DOUBLE PRECISION,
ADD COLUMN     "countryOfOrigin" VARCHAR(96),
ADD COLUMN     "currentWeightKg" DOUBLE PRECISION,
ADD COLUMN     "damBreed" VARCHAR(96),
ADD COLUMN     "damFatPercent" DOUBLE PRECISION,
ADD COLUMN     "damLactationCount" INTEGER,
ADD COLUMN     "damName" VARCHAR(160),
ADD COLUMN     "damProteinPercent" DOUBLE PRECISION,
ADD COLUMN     "damRegistrationNo" VARCHAR(96),
ADD COLUMN     "damSireName" VARCHAR(160),
ADD COLUMN     "descriptionBn" TEXT,
ADD COLUMN     "descriptionEn" TEXT,
ADD COLUMN     "dossierUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "easeOfCalvingScore" DOUBLE PRECISION,
ADD COLUMN     "geneticEvaluationJson" JSONB,
ADD COLUMN     "heartGirthCm" DOUBLE PRECISION,
ADD COLUMN     "heightAtWithersCm" DOUBLE PRECISION,
ADD COLUMN     "hornStatus" VARCHAR(48),
ADD COLUMN     "importerName" VARCHAR(160),
ADD COLUMN     "inbreedingCoeffPercent" DOUBLE PRECISION,
ADD COLUMN     "maternalGranddamName" VARCHAR(160),
ADD COLUMN     "nameBn" TEXT,
ADD COLUMN     "paternalGranddamName" VARCHAR(160),
ADD COLUMN     "paternalGrandsireName" VARCHAR(160),
ADD COLUMN     "registrationBody" VARCHAR(120),
ADD COLUMN     "registrationDate" TIMESTAMP(3),
ADD COLUMN     "repeatBreedingPercent" DOUBLE PRECISION,
ADD COLUMN     "semenType" VARCHAR(48),
ADD COLUMN     "sireName" VARCHAR(160),
ADD COLUMN     "sireRegistrationNo" VARCHAR(96),
ADD COLUMN     "stillbirthRatePercent" DOUBLE PRECISION,
ADD COLUMN     "studName" VARCHAR(160),
ADD COLUMN     "summaryBn" VARCHAR(600),
ADD COLUMN     "summaryEn" VARCHAR(600),
ADD COLUMN     "tagNo" VARCHAR(64),
ADD COLUMN     "taglineBn" VARCHAR(200),
ADD COLUMN     "taglineEn" VARCHAR(200);

-- CreateTable
CREATE TABLE "SemenBullMedia" (
    "id" TEXT NOT NULL,
    "bullId" TEXT NOT NULL,
    "kind" "SemenBullMediaKind" NOT NULL,
    "role" "SemenBullMediaRole" NOT NULL,
    "uploadedFileId" TEXT NOT NULL,
    "captionBn" VARCHAR(300),
    "captionEn" VARCHAR(300),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "moderationStatus" "SemenBullMediaStatus" NOT NULL DEFAULT 'DRAFT',
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "widthPx" INTEGER,
    "heightPx" INTEGER,
    "sizeBytes" INTEGER,
    "mimeType" VARCHAR(96),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SemenBullMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenBullProgeny" (
    "id" TEXT NOT NULL,
    "bullId" TEXT NOT NULL,
    "sex" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    "code" VARCHAR(96),
    "name" VARCHAR(160),
    "birthDate" TIMESTAMP(3),
    "damTag" VARCHAR(96),
    "ownerName" VARCHAR(160),
    "upazila" VARCHAR(96),
    "district" VARCHAR(96),
    "dailyMilkLitres" DOUBLE PRECISION,
    "lactationLitres" DOUBLE PRECISION,
    "classification" VARCHAR(96),
    "notes" VARCHAR(600),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SemenBullProgeny_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenBullEvent" (
    "id" TEXT NOT NULL,
    "bullId" TEXT NOT NULL,
    "kind" "SemenBullEventKind" NOT NULL,
    "occurredOn" TIMESTAMP(3) NOT NULL,
    "titleBn" VARCHAR(200) NOT NULL,
    "titleEn" VARCHAR(200),
    "detailBn" VARCHAR(1000),
    "detailEn" VARCHAR(1000),
    "fileId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SemenBullEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SemenBullMedia_bullId_sortOrder_idx" ON "SemenBullMedia"("bullId", "sortOrder");

-- CreateIndex
CREATE INDEX "SemenBullMedia_moderationStatus_isPublic_idx" ON "SemenBullMedia"("moderationStatus", "isPublic");

-- CreateIndex
CREATE UNIQUE INDEX "SemenBullMedia_bullId_uploadedFileId_key" ON "SemenBullMedia"("bullId", "uploadedFileId");

-- CreateIndex
CREATE INDEX "SemenBullProgeny_bullId_sortOrder_idx" ON "SemenBullProgeny"("bullId", "sortOrder");

-- CreateIndex
CREATE INDEX "SemenBullEvent_bullId_occurredOn_idx" ON "SemenBullEvent"("bullId", "occurredOn");

-- CreateIndex
CREATE INDEX "SemenBull_semenProviderId_status_idx" ON "SemenBull"("semenProviderId", "status");

-- AddForeignKey
ALTER TABLE "SemenBullMedia" ADD CONSTRAINT "SemenBullMedia_bullId_fkey" FOREIGN KEY ("bullId") REFERENCES "SemenBull"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenBullProgeny" ADD CONSTRAINT "SemenBullProgeny_bullId_fkey" FOREIGN KEY ("bullId") REFERENCES "SemenBull"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenBullEvent" ADD CONSTRAINT "SemenBullEvent_bullId_fkey" FOREIGN KEY ("bullId") REFERENCES "SemenBull"("id") ON DELETE CASCADE ON UPDATE CASCADE;
