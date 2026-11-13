-- Doctor practice tracks (cattle/goat, poultry/duck, pet) + pet-specific documents.
ALTER TYPE "PartnerDocumentType" ADD VALUE 'PET_EXPERIENCE_CERTIFICATE';
ALTER TYPE "PartnerDocumentType" ADD VALUE 'PET_PRACTICE_PROOF';
ALTER TYPE "PartnerDocumentType" ADD VALUE 'PET_CLINIC_PHOTO';

CREATE TYPE "DoctorTrackKind" AS ENUM ('CATTLE_GOAT', 'POULTRY_DUCK', 'PET');

CREATE TABLE "DoctorTrack" (
  "id" TEXT NOT NULL,
  "doctorProfileId" TEXT NOT NULL,
  "kind" "DoctorTrackKind" NOT NULL,
  "status" "ProviderStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
  "reviewNote" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "practiceName" TEXT,
  "practiceType" TEXT,
  "practiceAddress" TEXT,
  "practiceLicenseNo" TEXT,
  "yearsPracticing" INTEGER,
  "monthlyCases" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DoctorTrack_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DoctorTrack_doctorProfileId_kind_key" ON "DoctorTrack"("doctorProfileId", "kind");
CREATE INDEX "DoctorTrack_kind_status_idx" ON "DoctorTrack"("kind", "status");

ALTER TABLE "DoctorTrack" ADD CONSTRAINT "DoctorTrack_doctorProfileId_fkey"
  FOREIGN KEY ("doctorProfileId") REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Existing doctors: create tracks from their species focus, status follows the doctor.
INSERT INTO "DoctorTrack" ("id", "doctorProfileId", "kind", "status", "updatedAt")
SELECT 'trk_' || md5(d."id" || x.kind), d."id", x.kind::"DoctorTrackKind", d."providerStatus", CURRENT_TIMESTAMP
FROM "DoctorProfile" d
CROSS JOIN LATERAL (
  SELECT CASE s WHEN 'cattle_goat' THEN 'CATTLE_GOAT' WHEN 'poultry_duck' THEN 'POULTRY_DUCK' ELSE 'PET' END AS kind
  FROM unnest(d."speciesFocus") AS s
) x
ON CONFLICT DO NOTHING;
