CREATE TABLE "DoctorServiceBase" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "doctorProfileId" TEXT NOT NULL REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "latitude" DOUBLE PRECISION NOT NULL CHECK ("latitude" BETWEEN -90 AND 90),
  "longitude" DOUBLE PRECISION NOT NULL CHECK ("longitude" BETWEEN -180 AND 180),
  "radiusKm" DOUBLE PRECISION NOT NULL CHECK ("radiusKm" > 0 AND "radiusKm" <= 100),
  "status" "ProviderStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
  "consentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DoctorServiceBase_nonzero" CHECK (NOT ("latitude" = 0 AND "longitude" = 0))
);
CREATE INDEX "DoctorServiceBase_doctorProfileId_status_idx" ON "DoctorServiceBase"("doctorProfileId", "status");
CREATE UNIQUE INDEX "DoctorServiceBase_one_active" ON "DoctorServiceBase"("doctorProfileId") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "DoctorServiceBase_one_pending" ON "DoctorServiceBase"("doctorProfileId") WHERE "status" = 'PENDING_VERIFICATION';
