BEGIN;
ALTER TABLE "DoctorProfile" ADD COLUMN "locationSyncConsentAt" TIMESTAMP(3);
ALTER TABLE "DoctorServiceBase" ADD COLUMN "areaId" TEXT;
ALTER TABLE "DoctorServiceBase" ADD CONSTRAINT "DoctorServiceBase_areaId_fkey"
  FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "DoctorServiceBase_areaId_idx" ON "DoctorServiceBase"("areaId");
DROP INDEX "DoctorServiceBase_one_active";
DROP INDEX "DoctorServiceBase_one_pending";
CREATE UNIQUE INDEX "DoctorServiceBase_legacy_active" ON "DoctorServiceBase"("doctorProfileId")
  WHERE "status" = 'ACTIVE' AND "areaId" IS NULL;
CREATE UNIQUE INDEX "DoctorServiceBase_legacy_pending" ON "DoctorServiceBase"("doctorProfileId")
  WHERE "status" = 'PENDING_VERIFICATION' AND "areaId" IS NULL;
CREATE UNIQUE INDEX "DoctorServiceBase_area_active" ON "DoctorServiceBase"("doctorProfileId", "areaId")
  WHERE "status" = 'ACTIVE' AND "areaId" IS NOT NULL;
CREATE UNIQUE INDEX "DoctorServiceBase_area_pending" ON "DoctorServiceBase"("doctorProfileId", "areaId")
  WHERE "status" = 'PENDING_VERIFICATION' AND "areaId" IS NOT NULL;
COMMIT;
