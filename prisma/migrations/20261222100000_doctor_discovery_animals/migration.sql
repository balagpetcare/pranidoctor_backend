-- Service discovery has its own catalog; flock choices need not be registered as individual animals.
CREATE TABLE "DoctorDiscoveryAnimal" (
  "code" VARCHAR(40) PRIMARY KEY,
  "bookingSpecies" VARCHAR(40) NOT NULL,
  "group" VARCHAR(12) NOT NULL,
  "labelBn" TEXT NOT NULL,
  "labelEn" TEXT NOT NULL,
  "imageKey" VARCHAR(80),
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "DoctorDiscoveryAnimal_group_check" CHECK ("group" IN ('FARM', 'PET'))
);
CREATE INDEX "DoctorDiscoveryAnimal_isActive_group_sortOrder_idx"
  ON "DoctorDiscoveryAnimal" ("isActive", "group", "sortOrder");

INSERT INTO "DoctorDiscoveryAnimal" ("code", "bookingSpecies", "group", "labelBn", "labelEn", "imageKey", "sortOrder") VALUES
  ('COW', 'cow', 'FARM', 'গরু', 'Cow', 'cow', 10),
  ('GOAT', 'goat', 'FARM', 'ছাগল', 'Goat', 'goat', 20),
  ('CHICKEN', 'hen', 'FARM', 'মুরগি', 'Chicken', 'chicken', 30),
  ('DUCK', 'duck', 'FARM', 'হাঁস', 'Duck', 'duck', 40),
  ('DOG', 'dog', 'PET', 'কুকুর', 'Dog', 'dog', 110),
  ('CAT', 'cat', 'PET', 'বিড়াল', 'Cat', 'cat', 120),
  ('RABBIT', 'rabbit', 'PET', 'খরগোশ', 'Rabbit', 'rabbit', 130),
  ('PET_BIRD', 'bird', 'PET', 'পোষা পাখি', 'Pet bird', 'bird', 140),
  ('REPTILE', 'reptile', 'PET', 'সরীসৃপ', 'Reptile', 'reptile', 150),
  ('OTHER_PET', 'other_pet', 'PET', 'অন্যান্য পোষা প্রাণী', 'Other pets', 'other_pet', 190)
ON CONFLICT ("code") DO NOTHING;
