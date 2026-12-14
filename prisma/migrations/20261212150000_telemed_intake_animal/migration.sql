-- Link a telemedicine consultation to the customer's registered animal (optional).
-- Additive only: nullable column, FK with SET NULL, index. No data is changed.
ALTER TABLE "TelemedConsultation" ADD COLUMN "intakeAnimalId" TEXT;

CREATE INDEX "TelemedConsultation_intakeAnimalId_idx" ON "TelemedConsultation"("intakeAnimalId");

ALTER TABLE "TelemedConsultation"
  ADD CONSTRAINT "TelemedConsultation_intakeAnimalId_fkey"
  FOREIGN KEY ("intakeAnimalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
