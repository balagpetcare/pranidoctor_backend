-- Additive only: one new table + starting groups. Existing data is untouched; re-running is safe.
CREATE TABLE IF NOT EXISTS "TelemedSpeciesGroup" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "label" VARCHAR(60) NOT NULL,
  "speciesCodes" JSONB NOT NULL DEFAULT '[]',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelemedSpeciesGroup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TelemedSpeciesGroup_code_key" ON "TelemedSpeciesGroup"("code");
CREATE INDEX IF NOT EXISTS "TelemedSpeciesGroup_isActive_sortOrder_idx" ON "TelemedSpeciesGroup"("isActive", "sortOrder");

-- Starting groups: the species are matched from the live catalog by code; admins can correct the list later.
INSERT INTO "TelemedSpeciesGroup" ("id","code","label","speciesCodes","sortOrder","isActive","updatedAt")
VALUES ('qsg_cattle','cattle','গরু / মহিষ',(SELECT COALESCE(jsonb_agg("code" ORDER BY "code"), '[]'::jsonb) FROM "AnimalSpecies" WHERE "code" ~* '(COW|CATTLE|BUFFALO|BULL|OX)'),10,true,CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
INSERT INTO "TelemedSpeciesGroup" ("id","code","label","speciesCodes","sortOrder","isActive","updatedAt")
VALUES ('qsg_small','small','ছাগল / ভেড়া',(SELECT COALESCE(jsonb_agg("code" ORDER BY "code"), '[]'::jsonb) FROM "AnimalSpecies" WHERE "code" ~* '(GOAT|SHEEP)'),20,true,CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
INSERT INTO "TelemedSpeciesGroup" ("id","code","label","speciesCodes","sortOrder","isActive","updatedAt")
VALUES ('qsg_poultry','poultry','হাঁস / মুরগি',(SELECT COALESCE(jsonb_agg("code" ORDER BY "code"), '[]'::jsonb) FROM "AnimalSpecies" WHERE "code" ~* '(CHICKEN|HEN|DUCK|POULTRY|TURKEY|GOOSE|GEESE|QUAIL|PIGEON|BROILER|LAYER)'),30,true,CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
INSERT INTO "TelemedSpeciesGroup" ("id","code","label","speciesCodes","sortOrder","isActive","updatedAt")
VALUES ('qsg_pet','pet','কুকুর / বিড়াল',(SELECT COALESCE(jsonb_agg("code" ORDER BY "code"), '[]'::jsonb) FROM "AnimalSpecies" WHERE "kind"::text = 'PET'),40,true,CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
