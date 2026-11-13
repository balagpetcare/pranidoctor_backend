-- Admin review feedback for partner applications (doctor, health worker).
-- AI technician already has adminNote / correctionNote.
ALTER TABLE "DoctorProfile" ADD COLUMN "reviewNote" TEXT,
ADD COLUMN "reviewedAt" TIMESTAMP(3);

ALTER TABLE "HealthWorkerProfile" ADD COLUMN "reviewNote" TEXT,
ADD COLUMN "reviewedAt" TIMESTAMP(3);
