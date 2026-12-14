-- Vaccine product reproductive-safety policy (fail-safe: UNKNOWN blocks pregnant/lactating/unknown-state animals).
ALTER TABLE "VaccineProduct"
  ADD COLUMN "pregnancyPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "lactationPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "reproNoteBn" TEXT,
  ADD COLUMN "milkWithdrawalDays" INTEGER,
  ADD COLUMN "meatWithdrawalDays" INTEGER;
