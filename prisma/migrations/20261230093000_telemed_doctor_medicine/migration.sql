-- A doctor's own saved medicines ("আমার তালিকায় সংরক্ষণ").
--
-- Additive only: a new table, no existing table touched. A free-typed medicine with a required form
-- (strength, generic and company optional) belongs to the doctor who saved it, is reused across that
-- doctor's consultations, and is never written into the shared CatalogMedicine table. No foreign key
-- is declared on purpose, matching TelemedDoctorQuestion: a sent prescription carries its own copy of
-- the medicine line, so deleting a user must not delete the saved entry it referred to.

CREATE TABLE IF NOT EXISTS "TelemedDoctorMedicine" (
  "id"           TEXT         NOT NULL,
  "doctorUserId" TEXT         NOT NULL,
  "name"         VARCHAR(120) NOT NULL,
  "form"         VARCHAR(60)  NOT NULL,
  "strength"     VARCHAR(60),
  "generic"      VARCHAR(120),
  "company"      VARCHAR(120),
  "isActive"     BOOLEAN      NOT NULL DEFAULT true,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelemedDoctorMedicine_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TelemedDoctorMedicine_doctorUserId_isActive_idx"
  ON "TelemedDoctorMedicine"("doctorUserId", "isActive");
