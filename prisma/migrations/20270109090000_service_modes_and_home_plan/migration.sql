-- Service catalog by delivery mode -> species -> category.
-- Additive only: no existing row is deleted and no existing price is changed.

-- Separate fee for "call now"; NULL means the same as priceBdt.
ALTER TABLE "ProviderServiceOffering" ADD COLUMN IF NOT EXISTS "instantPriceBdt" DECIMAL(12,2);
-- Replaced legacy rows: hidden from the partner app, kept for history.
ALTER TABLE "ProviderServiceOffering" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);

-- Where patients come for a CLINIC_VISIT service.
ALTER TABLE "DoctorProfile" ADD COLUMN IF NOT EXISTS "clinicName" VARCHAR(120);
ALTER TABLE "DoctorProfile" ADD COLUMN IF NOT EXISTS "clinicAddress" VARCHAR(300);

-- Dated home-visit plan: which area the doctor visits, on which day, at what time.
CREATE TABLE IF NOT EXISTS "DoctorHomeVisitSlot" (
    "id" TEXT NOT NULL,
    "doctorProfileId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "areaId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DoctorHomeVisitSlot_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DoctorHomeVisitSlot_minutes_check" CHECK ("startMinute" >= 0 AND "endMinute" <= 1440 AND "startMinute" < "endMinute"),
    CONSTRAINT "DoctorHomeVisitSlot_doctorProfileId_fkey" FOREIGN KEY ("doctorProfileId") REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DoctorHomeVisitSlot_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "DoctorHomeVisitSlot_doctorProfileId_date_idx" ON "DoctorHomeVisitSlot"("doctorProfileId", "date");
CREATE INDEX IF NOT EXISTS "DoctorHomeVisitSlot_areaId_date_idx" ON "DoctorHomeVisitSlot"("areaId", "date");

-- Deworming becomes its own category.
UPDATE "ServiceCatalogItem" SET "category" = 'DEWORMING', "updatedAt" = CURRENT_TIMESTAMP
 WHERE "key" IN ('pet_deworming', 'fs_deworming') AND "category" IN ('TREATMENT', 'FIELD');

-- The poultry vaccination programme is a doctor's visit to the farm.
UPDATE "ServiceCatalogItem" SET "mode" = 'HOME_VISIT', "updatedAt" = CURRENT_TIMESTAMP
 WHERE "key" = 'pd_vaccination_program' AND "mode" = 'FIELD_SERVICE';

-- Each service is listed once per delivery mode. Copy the existing rows to the mode they lack.
INSERT INTO "ServiceCatalogItem" ("id", "key", "titleBn", "description", "category", "providerKinds", "species", "mode",
  "minPriceBdt", "maxPriceBdt", "suggestedDurationMinutes", "isActive", "sortOrder", "includes", "createdAt", "updatedAt")
SELECT 'cat_' || v.new_key, v.new_key, COALESCE(v.title, s."titleBn"), s."description", s."category",
  ARRAY['DOCTOR']::"ProviderKind"[], v.species, v.mode::"ProviderServiceMode",
  s."minPriceBdt", s."maxPriceBdt", s."suggestedDurationMinutes", true, s."sortOrder", s."includes", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES
  ('pet_vaccination',  'pet_vaccination_home',  NULL,                                   ARRAY['pet'],                      'HOME_VISIT'),
  ('pet_deworming',    'pet_deworming_home',    NULL,                                   ARRAY['pet'],                      'HOME_VISIT'),
  ('pet_spay',         'pet_spay_home',         NULL,                                   ARRAY['pet'],                      'HOME_VISIT'),
  ('pet_neuter',       'pet_neuter_home',       NULL,                                   ARRAY['pet'],                      'HOME_VISIT'),
  ('pet_pyometra',     'pet_pyometra_home',     NULL,                                   ARRAY['pet'],                      'HOME_VISIT'),
  ('pet_cesarean',     'pet_cesarean_home',     NULL,                                   ARRAY['pet'],                      'HOME_VISIT'),
  ('pet_wound',        'pet_wound_home',        NULL,                                   ARRAY['pet'],                      'HOME_VISIT'),
  ('pet_skin',         'pet_skin_home',         NULL,                                   ARRAY['pet'],                      'HOME_VISIT'),
  ('pet_lab_sample',   'pet_lab_sample_home',   NULL,                                   ARRAY['pet'],                      'HOME_VISIT'),
  ('fs_vaccination',   'cg_vaccination_home',   'টিকাদান (গরু-ছাগল)',                   ARRAY['cattle_goat'],              'HOME_VISIT'),
  ('fs_deworming',     'farm_deworming_home',   'কৃমিনাশক প্রয়োগ',                      ARRAY['cattle_goat','poultry_duck'], 'HOME_VISIT'),
  ('fs_saline',        'cg_saline_home',        NULL,                                   ARRAY['cattle_goat'],              'HOME_VISIT'),
  ('cg_dystocia',      'cg_dystocia_home',      NULL,                                   ARRAY['cattle_goat'],              'HOME_VISIT'),
  ('pet_clinic_visit', 'farm_clinic_visit',     'চেম্বারে দেখানো ও পরামর্শ',            ARRAY['cattle_goat','poultry_duck'], 'CLINIC_VISIT'),
  ('cg_surgery',       'cg_surgery_clinic',     NULL,                                   ARRAY['cattle_goat'],              'CLINIC_VISIT'),
  ('cg_mastitis',      'cg_mastitis_clinic',    NULL,                                   ARRAY['cattle_goat'],              'CLINIC_VISIT'),
  ('fs_vaccination',   'farm_vaccination_clinic', 'টিকাদান',                            ARRAY['cattle_goat','poultry_duck'], 'CLINIC_VISIT'),
  ('fs_deworming',     'farm_deworming_clinic', 'কৃমিনাশক প্রয়োগ',                      ARRAY['cattle_goat','poultry_duck'], 'CLINIC_VISIT')
) AS v(source_key, new_key, title, species, mode)
JOIN "ServiceCatalogItem" s ON s."key" = v.source_key
WHERE s."archivedAt" IS NULL
ON CONFLICT DO NOTHING;
