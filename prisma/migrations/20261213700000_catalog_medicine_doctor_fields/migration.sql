-- Additive only: doctor-set clinical values on the brand itself (override the generic default).
ALTER TABLE "CatalogMedicine" ADD COLUMN IF NOT EXISTS "withdrawalMilkDays" INTEGER;
ALTER TABLE "CatalogMedicine" ADD COLUMN IF NOT EXISTS "withdrawalMeatDays" INTEGER;
ALTER TABLE "CatalogMedicine" ADD COLUMN IF NOT EXISTS "prescriptionRequired" BOOLEAN;
ALTER TABLE "CatalogMedicine" ADD COLUMN IF NOT EXISTS "doctorNotes" TEXT;
