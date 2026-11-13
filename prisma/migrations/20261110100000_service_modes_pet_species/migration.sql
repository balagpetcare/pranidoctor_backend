-- Service delivery modes: split the single EMERGENCY mode into a remote call and a home call.
-- (ALTER TYPE ... ADD VALUE cannot run inside the same transaction as statements that use the new value.)
ALTER TYPE "ProviderServiceMode" ADD VALUE IF NOT EXISTS 'EMERGENCY_CALL';
ALTER TYPE "ProviderServiceMode" ADD VALUE IF NOT EXISTS 'EMERGENCY_HOME';

-- Doctor pet track: which pet species the doctor is approved for (cat | dog | bird | other_pet).
ALTER TABLE "DoctorTrack" ADD COLUMN IF NOT EXISTS "petSpecies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Keep existing pet-track doctors working: until now "pet" covered every pet species.
UPDATE "DoctorTrack"
SET "petSpecies" = ARRAY['cat','dog','bird','other_pet']
WHERE "kind" = 'PET' AND cardinality("petSpecies") = 0;

-- Pet species under the "pet" root of the service-catalog category tree (root keeps the pet practice track).
INSERT INTO "CatalogCategory" ("id","parentId","key","nameBn","sortOrder","updatedAt")
SELECT v."id", r."id", v."key", v."nameBn", v."sortOrder", CURRENT_TIMESTAMP
FROM (VALUES
  ('cat_pet_cat',  'pet_cat',        'বিড়াল',               10),
  ('cat_pet_dog',  'pet_dog',        'কুকুর',               20),
  ('cat_pet_bird', 'pet_bird',       'পাখি',                30),
  ('cat_pet_other','pet_other_pet',  'অন্যান্য পোষা প্রাণী', 40)
) AS v("id","key","nameBn","sortOrder")
JOIN "CatalogCategory" r ON r."key" = 'pet' AND r."parentId" IS NULL
ON CONFLICT DO NOTHING;
