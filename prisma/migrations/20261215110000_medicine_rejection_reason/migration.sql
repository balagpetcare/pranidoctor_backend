ALTER TABLE "medicine_brands" ADD COLUMN IF NOT EXISTS "verificationRejectionReason" TEXT;
ALTER TABLE "VaccineProduct" ADD COLUMN IF NOT EXISTS "verificationRejectionReason" TEXT;
