-- Where a farmer can obtain the vaccine (admin-entered). Idempotent.
ALTER TABLE "VaccineProduct" ADD COLUMN IF NOT EXISTS "availabilityChannels" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "VaccineProduct" ADD COLUMN IF NOT EXISTS "availabilityNoteBn" TEXT;
