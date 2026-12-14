-- Owner proof photo when confirming a deworming dose (idempotent).
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'DEWORM_DOSE_PROOF';
ALTER TABLE "DewormEvent" ADD COLUMN IF NOT EXISTS "proofUploadIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
