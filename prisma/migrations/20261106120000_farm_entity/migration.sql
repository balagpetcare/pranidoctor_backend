-- CreateEnum
CREATE TYPE "FarmType" AS ENUM ('CATTLE', 'POULTRY', 'DUCK', 'GOAT', 'PIGEON', 'QUAIL', 'TURKEY', 'OTHER');

-- CreateEnum
CREATE TYPE "FarmSubType" AS ENUM ('CATTLE_DAIRY', 'CATTLE_FATTENING', 'POULTRY_LAYER', 'POULTRY_BROILER', 'POULTRY_SONALI');

-- CreateTable
CREATE TABLE "Farm" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "FarmType" NOT NULL DEFAULT 'OTHER',
    "subType" "FarmSubType",
    "divisionId" TEXT,
    "districtId" TEXT,
    "upazilaId" TEXT,
    "unionId" TEXT,
    "villageId" TEXT,
    "villageName" TEXT,
    "line1" TEXT,
    "locationLabel" TEXT,
    "coverPhotoUrl" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Farm_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Farm_customerId_active_idx" ON "Farm"("customerId", "active");

-- CreateIndex
CREATE INDEX "Farm_unionId_idx" ON "Farm"("unionId");

-- AddForeignKey
ALTER TABLE "Farm" ADD CONSTRAINT "Farm_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
