-- Owner-declared pregnancy state for individual female animals (vaccination/deworming gates).
ALTER TABLE "VaccinationSubjectSetup" ADD COLUMN "pregnancyState" VARCHAR(16);
ALTER TABLE "VaccinationSubjectSetup" ADD COLUMN "pregnancyAnsweredOn" DATE;
