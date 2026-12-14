-- DropForeignKey
ALTER TABLE "ServiceRequest" DROP CONSTRAINT "ServiceRequest_animalId_fkey";

-- DropForeignKey
ALTER TABLE "TreatmentRecord" DROP CONSTRAINT "TreatmentRecord_animalId_fkey";

-- DropForeignKey
ALTER TABLE "Prescription" DROP CONSTRAINT "Prescription_animalId_fkey";

-- AlterTable
ALTER TABLE "ServiceRequest" ALTER COLUMN "animalId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "TreatmentRecord" ALTER COLUMN "animalId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Prescription" ALTER COLUMN "animalId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentRecord" ADD CONSTRAINT "TreatmentRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
