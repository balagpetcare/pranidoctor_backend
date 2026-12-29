-- Admin animal directory at tens of millions of animals. Needs pd_text_grams() from 20261231130000_customer_directory_scale.
--
-- On a large live database, create these indexes by hand first with CREATE INDEX CONCURRENTLY (same names):
-- IF NOT EXISTS then turns this file into a no-op. Plain CREATE INDEX blocks new registrations while it runs.

-- 1. Keyset paging, newest first, for the whole list and for each filter.
CREATE INDEX IF NOT EXISTS "Animal_createdAt_id_idx" ON "Animal"("createdAt", "id");
CREATE INDEX IF NOT EXISTS "Animal_speciesId_createdAt_id_idx" ON "Animal"("speciesId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "Animal_breedId_createdAt_id_idx" ON "Animal"("breedId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "Animal_status_createdAt_id_idx" ON "Animal"("status", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "Animal_stage_createdAt_id_idx" ON "Animal"("stage", "createdAt", "id");
-- Head counts by species and status without reading the table.
CREATE INDEX IF NOT EXISTS "Animal_deletedAt_speciesId_status_idx" ON "Animal"("deletedAt", "speciesId", "status");
-- Prefixes of the indexes above.
DROP INDEX IF EXISTS "Animal_speciesId_idx";
DROP INDEX IF EXISTS "Animal_deletedAt_idx";

-- 2. "Contains" search on name and tag, in any script.
CREATE INDEX IF NOT EXISTS "Animal_name_grams_idx" ON "Animal" USING GIN (pd_text_grams("name"));
CREATE INDEX IF NOT EXISTS "Animal_tagNumber_grams_idx" ON "Animal" USING GIN (pd_text_grams("tagNumber"));
-- Ear tag, RFID or farm code, typed in full.
CREATE INDEX IF NOT EXISTS "AnimalIdentifier_normalizedValue_idx" ON "AnimalIdentifier"("normalizedValue");

-- 3. One animal's records: these tables could only be searched by farm, person or date until now.
CREATE INDEX IF NOT EXISTS "AiServiceRequest_animalId_idx" ON "AiServiceRequest"("animalId");
CREATE INDEX IF NOT EXISTS "AiServiceRecord_animalId_idx" ON "AiServiceRecord"("animalId");
CREATE INDEX IF NOT EXISTS "HeatReminder_animalId_idx" ON "HeatReminder"("animalId");
CREATE INDEX IF NOT EXISTS "TreatmentRecord_animalId_idx" ON "TreatmentRecord"("animalId");
CREATE INDEX IF NOT EXISTS "Prescription_animalId_idx" ON "Prescription"("animalId");
CREATE INDEX IF NOT EXISTS "FarmLedgerEntry_animalId_idx" ON "FarmLedgerEntry"("animalId");
CREATE INDEX IF NOT EXISTS "FarmTask_animalId_idx" ON "FarmTask"("animalId");
