-- Address now uses the Area master (district + upazila) with permanent and present addresses.
ALTER TABLE "PartnerPublicProfile"
  DROP COLUMN IF EXISTS "district",
  DROP COLUMN IF EXISTS "upazila",
  DROP COLUMN IF EXISTS "unionName",
  DROP COLUMN IF EXISTS "village",
  DROP COLUMN IF EXISTS "addressLine",
  ADD COLUMN "permanentDistrictId" TEXT,
  ADD COLUMN "permanentUpazilaId" TEXT,
  ADD COLUMN "permanentAddress" TEXT,
  ADD COLUMN "presentDistrictId" TEXT,
  ADD COLUMN "presentUpazilaId" TEXT,
  ADD COLUMN "presentAddress" TEXT;
