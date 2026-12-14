-- Additive Medicine Portal foundation.
ALTER TABLE "medicine_brands" ADD COLUMN IF NOT EXISTS "verification" "VaccineProductVerification" NOT NULL DEFAULT 'UNVERIFIED', ADD COLUMN IF NOT EXISTS "verifiedByUserId" TEXT, ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "submittedByUserId" TEXT, ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "vetReviewedByUserId" TEXT, ADD COLUMN IF NOT EXISTS "vetReviewedAt" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "vetReviewHash" VARCHAR(64);
ALTER TABLE "VaccineProduct" ADD COLUMN IF NOT EXISTS "submittedByUserId" TEXT, ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "vetReviewedByUserId" TEXT, ADD COLUMN IF NOT EXISTS "vetReviewedAt" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "vetReviewHash" VARCHAR(64);
CREATE INDEX IF NOT EXISTS "MedicineBrand_verification_idx" ON "medicine_brands"("verification");
CREATE TABLE IF NOT EXISTS "MedicineQualityReport" (
"id" TEXT NOT NULL, "brandId" TEXT, "vaccineProductId" TEXT, "dewormProductId" TEXT, "companyId" TEXT NOT NULL, "reporterUserId" TEXT, "reporterType" VARCHAR(16) NOT NULL, "category" VARCHAR(24) NOT NULL, "severity" VARCHAR(16) NOT NULL, "description" TEXT NOT NULL, "batchNo" VARCHAR(64), "status" VARCHAR(20) NOT NULL DEFAULT 'NEW', "companyResponse" TEXT, "respondedAt" TIMESTAMP(3), "adminNote" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "MedicineQualityReport_pkey" PRIMARY KEY ("id"));
CREATE INDEX IF NOT EXISTS "MedicineQualityReport_companyId_status_createdAt_idx" ON "MedicineQualityReport"("companyId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "MedicineQualityReport_reporterUserId_idx" ON "MedicineQualityReport"("reporterUserId");
CREATE INDEX IF NOT EXISTS "MedicineQualityReport_brandId_idx" ON "MedicineQualityReport"("brandId");
CREATE INDEX IF NOT EXISTS "MedicineQualityReport_vaccineProductId_idx" ON "MedicineQualityReport"("vaccineProductId");
CREATE INDEX IF NOT EXISTS "MedicineQualityReport_dewormProductId_idx" ON "MedicineQualityReport"("dewormProductId");
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "vet_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "medicine_brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_vaccineProductId_fkey" FOREIGN KEY ("vaccineProductId") REFERENCES "VaccineProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_dewormProductId_fkey" FOREIGN KEY ("dewormProductId") REFERENCES "DewormProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;
