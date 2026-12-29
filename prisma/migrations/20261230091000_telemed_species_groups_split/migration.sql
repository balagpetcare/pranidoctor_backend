-- One question group per species, instead of one "pet" group covering five species.
--
-- The single `pet` group mixed dog, cat, rabbit, pet bird and other-pet questions, so a dog
-- consultation was offered a rabbit's GI-stasis question and a bird's droppings question. Splitting
-- it is additive and reversible:
--
--   * five new groups (dog, cat, rabbit, pet_bird, other_pet), each holding exactly one catalog code,
--     so every active AnimalSpecies row lands in exactly one group and the split loses no species;
--   * questions that used to apply to the whole `pet` group are re-tagged to all five new groups,
--     so nothing a doctor saw before disappears — the same question still appears, now filtered by
--     the animal's own species;
--   * the old `pet` group is deactivated rather than deleted, so admin history and any item still
--     pointing at it stay readable;
--   * no species row is created. Poultry has no AnimalSpecies rows, so no poultry group is invented.
--
-- Then the sex restriction, using the column added in the previous migration: milk and reproduction
-- questions are marked FEMALE. A question about the udder or a pregnancy has no meaning for a male
-- animal, and until now it was offered for every animal of a milk species.

INSERT INTO "TelemedSpeciesGroup" ("id","code","label","speciesCodes","sortOrder","isActive","createdAt","updatedAt") VALUES
  ('qsg_dog','dog','কুকুর','["DOG"]'::jsonb,110,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
  ('qsg_cat','cat','বিড়াল','["CAT"]'::jsonb,120,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
  ('qsg_rabbit','rabbit','খরগোশ','["RABBIT"]'::jsonb,130,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
  ('qsg_pet_bird','pet_bird','পোষা পাখি','["PET_BIRD"]'::jsonb,140,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
  ('qsg_other_pet','other_pet','অন্যান্য পোষা প্রাণী','["OTHER_PET"]'::jsonb,150,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Every item that listed "pet" now lists the five species groups. An item that also listed another
-- group (d_vomit is pet + poultry) keeps that group: only the "pet" element is replaced.
UPDATE "TelemedQuestionItem" AS i
SET species = (
  SELECT jsonb_agg(DISTINCT element ORDER BY element)
  FROM jsonb_array_elements_text(
    CASE
      WHEN i.species @> '["pet"]'::jsonb
        THEN (i.species - 'pet') || '["dog","cat","rabbit","pet_bird","other_pet"]'::jsonb
      ELSE i.species
    END
  ) AS element
)
WHERE i.species @> '["pet"]'::jsonb;

UPDATE "TelemedSpeciesGroup"
SET "isActive" = false, "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" = 'pet';

UPDATE "TelemedQuestionItem" AS i
SET sex = 'FEMALE', "updatedAt" = CURRENT_TIMESTAMP
WHERE i.sex IS NULL
  AND i."categoryId" IN (SELECT c.id FROM "TelemedQuestionCategory" c WHERE c.code IN ('milk','repro'));
