-- Vaccine product label photos: new upload purpose + id list on the product.
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'ADMIN_VACCINE_LABEL';
ALTER TABLE "VaccineProduct" ADD COLUMN "labelImageFileIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
