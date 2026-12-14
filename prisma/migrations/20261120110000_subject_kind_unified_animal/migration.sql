-- Subject kinds ANIMAL_PROFILE and LIVESTOCK are replaced by ANIMAL (unified registry).
-- Dev-only: rows that pointed at the removed animal tables are stale test data and are deleted.
DELETE FROM "VaccinationPlan" WHERE "subjectKind"::text <> 'FLOCK';
DELETE FROM "DewormPlan" WHERE "subjectKind"::text <> 'FLOCK';
DELETE FROM "VaccinationEvent" WHERE "subjectKind"::text <> 'FLOCK';
DELETE FROM "DewormEvent" WHERE "subjectKind"::text <> 'FLOCK';
DELETE FROM "VaccinationSubjectSetup" WHERE "subjectKind"::text <> 'FLOCK';
DELETE FROM "DewormSubjectSetup" WHERE "subjectKind"::text <> 'FLOCK';

ALTER TYPE "VaccinationSubjectKind" RENAME TO "VaccinationSubjectKind_old";
CREATE TYPE "VaccinationSubjectKind" AS ENUM ('ANIMAL', 'FLOCK');
ALTER TABLE "VaccinationSubjectSetup" ALTER COLUMN "subjectKind" TYPE "VaccinationSubjectKind" USING ("subjectKind"::text::"VaccinationSubjectKind");
ALTER TABLE "VaccinationEvent" ALTER COLUMN "subjectKind" TYPE "VaccinationSubjectKind" USING ("subjectKind"::text::"VaccinationSubjectKind");
ALTER TABLE "VaccinationPlan" ALTER COLUMN "subjectKind" TYPE "VaccinationSubjectKind" USING ("subjectKind"::text::"VaccinationSubjectKind");
ALTER TABLE "DewormSubjectSetup" ALTER COLUMN "subjectKind" TYPE "VaccinationSubjectKind" USING ("subjectKind"::text::"VaccinationSubjectKind");
ALTER TABLE "DewormEvent" ALTER COLUMN "subjectKind" TYPE "VaccinationSubjectKind" USING ("subjectKind"::text::"VaccinationSubjectKind");
ALTER TABLE "DewormPlan" ALTER COLUMN "subjectKind" TYPE "VaccinationSubjectKind" USING ("subjectKind"::text::"VaccinationSubjectKind");
DROP TYPE "VaccinationSubjectKind_old";
