-- Additive only: rule-level lactation / unknown-history policies and the owner's lactation answer.
CREATE TYPE "VaccineRuleLactationPolicy" AS ENUM ('NO_RESTRICTION', 'DEFER', 'CONTRAINDICATED');
CREATE TYPE "VaccineUnknownHistoryPolicy" AS ENUM ('ALLOW_CATCH_UP', 'VET_REVIEW', 'DO_NOT_GIVE');
CREATE TYPE "VaccinationLactationState" AS ENUM ('LACTATING', 'NOT_LACTATING');

ALTER TABLE "VaccineRuleVersion" ADD COLUMN "lactationPolicy" "VaccineRuleLactationPolicy";
ALTER TABLE "VaccineRuleVersion" ADD COLUMN "unknownHistoryPolicy" "VaccineUnknownHistoryPolicy";
ALTER TABLE "VaccinationSubjectSetup" ADD COLUMN "lactationState" "VaccinationLactationState";
