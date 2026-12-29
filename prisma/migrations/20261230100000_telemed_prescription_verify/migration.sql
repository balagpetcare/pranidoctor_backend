-- Additive only (R10): a stable public doctor identifier and an opaque QR verification token.
-- No existing column is altered and no row is rewritten; both columns are nullable and backfilled
-- by scripts/backfill-prescription-verify.ts.

ALTER TABLE "DoctorProfile" ADD COLUMN "publicId" VARCHAR(16);

CREATE UNIQUE INDEX "DoctorProfile_publicId_key" ON "DoctorProfile"("publicId");

ALTER TABLE "TelemedPrescription" ADD COLUMN "verifyToken" VARCHAR(40);

CREATE UNIQUE INDEX "TelemedPrescription_verifyToken_key" ON "TelemedPrescription"("verifyToken");
