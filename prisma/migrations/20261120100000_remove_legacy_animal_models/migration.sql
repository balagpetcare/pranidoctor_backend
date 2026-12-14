-- DEV-ONLY DATA RESET. The old animal tables (AnimalProfile, Livestock) are removed and every table that
-- pointed at them now points at "Animal". Existing rows would violate the new foreign keys, so the
-- old test data is cleared first. CASCADE empties the tables that reference the two old animal tables
-- (bookings/service requests, treatments, prescriptions, milk, feed, vaccine, fattening, weight, ...).
-- Safe only because there is no production data yet (owner confirmed 2026-11-14).
TRUNCATE TABLE "AnimalProfile", "Livestock", "DewormingRecord" CASCADE;

-- DropForeignKey
ALTER TABLE "AnimalProfile" DROP CONSTRAINT "AnimalProfile_customerId_fkey";

-- DropForeignKey
ALTER TABLE "AnimalWeightMeasurement" DROP CONSTRAINT "AnimalWeightMeasurement_customerId_fkey";

-- DropForeignKey
ALTER TABLE "AnimalWeightMeasurement" DROP CONSTRAINT "AnimalWeightMeasurement_animalId_fkey";

-- DropForeignKey
ALTER TABLE "AnimalWeightMeasurement" DROP CONSTRAINT "AnimalWeightMeasurement_aiJobId_fkey";

-- DropForeignKey
ALTER TABLE "AnimalWeightMeasurement" DROP CONSTRAINT "AnimalWeightMeasurement_linkedWeightRecordId_fkey";

-- DropForeignKey
ALTER TABLE "AnimalWeightAiJob" DROP CONSTRAINT "AnimalWeightAiJob_customerId_fkey";

-- DropForeignKey
ALTER TABLE "WeightRecord" DROP CONSTRAINT "WeightRecord_animalId_fkey";

-- DropForeignKey
ALTER TABLE "FatteningBatchAnimal" DROP CONSTRAINT "FatteningBatchAnimal_animalId_fkey";

-- DropForeignKey
ALTER TABLE "ServiceRequest" DROP CONSTRAINT "ServiceRequest_animalId_fkey";

-- DropForeignKey
ALTER TABLE "TreatmentRecord" DROP CONSTRAINT "TreatmentRecord_animalId_fkey";

-- DropForeignKey
ALTER TABLE "Prescription" DROP CONSTRAINT "Prescription_animalId_fkey";

-- DropForeignKey
ALTER TABLE "MilkRecord" DROP CONSTRAINT "MilkRecord_animalId_fkey";

-- DropForeignKey
ALTER TABLE "FeedRecord" DROP CONSTRAINT "FeedRecord_animalId_fkey";

-- DropForeignKey
ALTER TABLE "HealthEvent" DROP CONSTRAINT "HealthEvent_animalId_fkey";

-- DropForeignKey
ALTER TABLE "VaccineRecord" DROP CONSTRAINT "VaccineRecord_animalId_fkey";

-- DropForeignKey
ALTER TABLE "FarmTreatment" DROP CONSTRAINT "FarmTreatment_animalId_fkey";

-- DropForeignKey
ALTER TABLE "Livestock" DROP CONSTRAINT "Livestock_customerId_fkey";

-- DropForeignKey
ALTER TABLE "LivestockImage" DROP CONSTRAINT "LivestockImage_livestockId_fkey";

-- DropForeignKey
ALTER TABLE "LivestockHealthRecord" DROP CONSTRAINT "LivestockHealthRecord_livestockId_fkey";

-- DropForeignKey
ALTER TABLE "LivestockVaccination" DROP CONSTRAINT "LivestockVaccination_livestockId_fkey";

-- DropForeignKey
ALTER TABLE "FeedConsumption" DROP CONSTRAINT "FeedConsumption_livestockId_fkey";

-- DropForeignKey
ALTER TABLE "FeedRecommendationLog" DROP CONSTRAINT "FeedRecommendationLog_livestockId_fkey";

-- DropForeignKey
ALTER TABLE "LivestockExpense" DROP CONSTRAINT "LivestockExpense_livestockId_fkey";

-- DropForeignKey
ALTER TABLE "feed_formulation_requests" DROP CONSTRAINT "feed_formulation_requests_livestockId_fkey";

-- DropForeignKey
ALTER TABLE "FeedRationPlan" DROP CONSTRAINT "FeedRationPlan_livestockId_fkey";

-- DropIndex
DROP INDEX "FeedConsumption_livestockId_idx";

-- DropIndex
DROP INDEX "FeedRecommendationLog_livestockId_planDate_idx";

-- DropIndex
DROP INDEX "LivestockExpense_livestockId_idx";

-- DropIndex
DROP INDEX "DewormingRecord_livestockId_idx";

-- DropIndex
DROP INDEX "FeedRationPlan_livestockId_status_idx";

-- AlterTable
ALTER TABLE "FeedConsumption" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT;

-- AlterTable
ALTER TABLE "FeedRecommendationLog" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "LivestockExpense" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT;

-- AlterTable
ALTER TABLE "feed_formulation_requests" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT;

-- AlterTable
ALTER TABLE "ai_feed_advisor_sessions" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT;

-- AlterTable
ALTER TABLE "AiSymptomCheckSession" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT;

-- AlterTable
ALTER TABLE "SmartRecommendation" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT;

-- AlterTable
ALTER TABLE "DewormingRecord" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "di_case_sessions" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT;

-- AlterTable
ALTER TABLE "AiFollowUpSuggestion" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT;

-- AlterTable
ALTER TABLE "FeedRationPlan" DROP COLUMN "livestockId",
ADD COLUMN     "animalId" TEXT;

-- DropTable
DROP TABLE "AnimalProfile";

-- DropTable
DROP TABLE "AnimalWeightMeasurement";

-- DropTable
DROP TABLE "AnimalWeightAiJob";

-- DropTable
DROP TABLE "Livestock";

-- DropTable
DROP TABLE "LivestockImage";

-- DropTable
DROP TABLE "LivestockHealthRecord";

-- DropTable
DROP TABLE "LivestockVaccination";

-- CreateIndex
CREATE INDEX "FeedConsumption_animalId_idx" ON "FeedConsumption"("animalId");

-- CreateIndex
CREATE INDEX "FeedRecommendationLog_animalId_planDate_idx" ON "FeedRecommendationLog"("animalId", "planDate");

-- CreateIndex
CREATE INDEX "LivestockExpense_animalId_idx" ON "LivestockExpense"("animalId");

-- CreateIndex
CREATE INDEX "DewormingRecord_animalId_idx" ON "DewormingRecord"("animalId");

-- CreateIndex
CREATE INDEX "FeedRationPlan_animalId_status_idx" ON "FeedRationPlan"("animalId", "status");

-- AddForeignKey
ALTER TABLE "WeightRecord" ADD CONSTRAINT "WeightRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FatteningBatchAnimal" ADD CONSTRAINT "FatteningBatchAnimal_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentRecord" ADD CONSTRAINT "TreatmentRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MilkRecord" ADD CONSTRAINT "MilkRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRecord" ADD CONSTRAINT "FeedRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthEvent" ADD CONSTRAINT "HealthEvent_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineRecord" ADD CONSTRAINT "VaccineRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmTreatment" ADD CONSTRAINT "FarmTreatment_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedConsumption" ADD CONSTRAINT "FeedConsumption_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRecommendationLog" ADD CONSTRAINT "FeedRecommendationLog_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LivestockExpense" ADD CONSTRAINT "LivestockExpense_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feed_formulation_requests" ADD CONSTRAINT "feed_formulation_requests_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRationPlan" ADD CONSTRAINT "FeedRationPlan_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
