-- CreateEnum
CREATE TYPE "AnimalKind" AS ENUM ('LARGE', 'PET');

-- CreateEnum
CREATE TYPE "AnimalSex" AS ENUM ('MALE', 'FEMALE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AnimalLifeStatus" AS ENUM ('ACTIVE', 'SOLD', 'DECEASED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AnimalPhotoAngle" AS ENUM ('LEFT', 'RIGHT', 'FRONT', 'REAR', 'TOP', 'BOTTOM', 'OTHER');

-- CreateEnum
CREATE TYPE "AnimalWeightSource" AS ENUM ('TAPE', 'KNOWN', 'ESTIMATE', 'AI');

-- CreateEnum
CREATE TYPE "AnimalAnalysisStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "AnimalSpecies" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" "AnimalKind" NOT NULL,
    "labelBn" TEXT NOT NULL,
    "labelEn" TEXT NOT NULL,
    "requiredAngles" "AnimalPhotoAngle"[],
    "minPhotos" INTEGER NOT NULL DEFAULT 1,
    "farmTypeCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnimalSpecies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalBreed" (
    "id" TEXT NOT NULL,
    "speciesId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "labelBn" TEXT NOT NULL,
    "labelEn" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnimalBreed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Animal" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "farmId" TEXT,
    "kind" "AnimalKind" NOT NULL,
    "speciesId" TEXT NOT NULL,
    "breedId" TEXT,
    "breedNote" TEXT,
    "name" TEXT,
    "sex" "AnimalSex" NOT NULL DEFAULT 'UNKNOWN',
    "dateOfBirth" DATE,
    "dobIsApproximate" BOOLEAN NOT NULL DEFAULT false,
    "color" TEXT,
    "tagNumber" TEXT,
    "qrCodePayload" TEXT,
    "notes" TEXT,
    "status" "AnimalLifeStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Animal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalPhoto" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "angle" "AnimalPhotoAngle" NOT NULL,
    "mediaAssetId" TEXT,
    "url" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnimalPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalMeasurement" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "source" "AnimalWeightSource" NOT NULL,
    "weightKg" DECIMAL(10,3),
    "heartGirthCm" DECIMAL(8,2),
    "bodyLengthCm" DECIMAL(8,2),
    "confidence" DECIMAL(5,4),
    "note" TEXT,
    "measuredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnimalMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalAnalysis" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "status" "AnimalAnalysisStatus" NOT NULL DEFAULT 'PENDING',
    "modelId" TEXT,
    "estimatedWeightKg" DECIMAL(10,3),
    "confidence" DECIMAL(5,4),
    "detectedBreedCode" TEXT,
    "detectedColor" TEXT,
    "bodyCondition" TEXT,
    "result" JSONB,
    "nextSteps" JSONB,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "AnimalAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AnimalSpecies_code_key" ON "AnimalSpecies"("code");

-- CreateIndex
CREATE INDEX "AnimalSpecies_kind_sortOrder_idx" ON "AnimalSpecies"("kind", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "AnimalBreed_speciesId_code_key" ON "AnimalBreed"("speciesId", "code");

-- CreateIndex
CREATE INDEX "Animal_ownerId_status_idx" ON "Animal"("ownerId", "status");

-- CreateIndex
CREATE INDEX "Animal_farmId_idx" ON "Animal"("farmId");

-- CreateIndex
CREATE INDEX "Animal_speciesId_idx" ON "Animal"("speciesId");

-- CreateIndex
CREATE INDEX "Animal_deletedAt_idx" ON "Animal"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Animal_ownerId_tagNumber_key" ON "Animal"("ownerId", "tagNumber");

-- CreateIndex
CREATE INDEX "AnimalPhoto_animalId_angle_idx" ON "AnimalPhoto"("animalId", "angle");

-- CreateIndex
CREATE INDEX "AnimalMeasurement_animalId_measuredAt_idx" ON "AnimalMeasurement"("animalId", "measuredAt");

-- CreateIndex
CREATE INDEX "AnimalAnalysis_animalId_createdAt_idx" ON "AnimalAnalysis"("animalId", "createdAt");

-- AddForeignKey
ALTER TABLE "AnimalBreed" ADD CONSTRAINT "AnimalBreed_speciesId_fkey" FOREIGN KEY ("speciesId") REFERENCES "AnimalSpecies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_speciesId_fkey" FOREIGN KEY ("speciesId") REFERENCES "AnimalSpecies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_breedId_fkey" FOREIGN KEY ("breedId") REFERENCES "AnimalBreed"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalPhoto" ADD CONSTRAINT "AnimalPhoto_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalMeasurement" ADD CONSTRAINT "AnimalMeasurement_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalAnalysis" ADD CONSTRAINT "AnimalAnalysis_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
