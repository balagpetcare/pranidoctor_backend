-- Question-bank sex restriction and the doctors' own questions.
--
-- Two additive changes, both safe on a live database:
--
--   * `TelemedQuestionItem.sex` is nullable, so every existing question keeps applying to both
--     sexes with no backfill. It exists so a milk or pregnancy question is never put in front of the
--     doctor for a male animal — the species filter alone could not express that.
--
--   * `TelemedDoctorQuestion` is a new table. A doctor's own question is authored by that doctor,
--     reused across consultations of the same species group, and never visible to another doctor;
--     mixing it into the shared bank would make one doctor's wording everyone's. No foreign key is
--     declared on purpose: deleting a user must not delete the questions a sent form still refers to
--     (the sent form carries its own copy of the question anyway).

ALTER TABLE "TelemedQuestionItem" ADD COLUMN IF NOT EXISTS "sex" VARCHAR(8);

CREATE TABLE IF NOT EXISTS "TelemedDoctorQuestion" (
  "id"           TEXT         NOT NULL,
  "doctorUserId" TEXT         NOT NULL,
  "groupCode"    VARCHAR(40),
  "text"         VARCHAR(200) NOT NULL,
  "type"         VARCHAR(10)  NOT NULL,
  "options"      JSONB        NOT NULL DEFAULT '[]',
  "unit"         VARCHAR(20),
  "isActive"     BOOLEAN      NOT NULL DEFAULT true,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelemedDoctorQuestion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TelemedDoctorQuestion_doctorUserId_groupCode_isActive_idx"
  ON "TelemedDoctorQuestion"("doctorUserId", "groupCode", "isActive");
