-- One farm per customer (FarmSite) with several sections (existing Farm rows).
-- Data-safe: nothing is deleted; Farm ids, animals, batches, ledgers stay where they are.
-- TAKE A DATABASE BACKUP BEFORE RUNNING (pg_dump).

-- 1) FarmSite
CREATE TABLE "FarmSite" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "coverPhotoUrl" TEXT,
    "divisionId" TEXT,
    "districtId" TEXT,
    "upazilaId" TEXT,
    "unionId" TEXT,
    "villageId" TEXT,
    "villageName" TEXT,
    "line1" TEXT,
    "locationLabel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FarmSite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FarmSite_customerId_key" ON "FarmSite"("customerId");

ALTER TABLE "FarmSite"
  ADD CONSTRAINT "FarmSite_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2) Farm (= section) points to its site
ALTER TABLE "Farm" ADD COLUMN "siteId" TEXT;
CREATE INDEX "Farm_siteId_idx" ON "Farm"("siteId");
ALTER TABLE "Farm"
  ADD CONSTRAINT "Farm_siteId_fkey"
  FOREIGN KEY ("siteId") REFERENCES "FarmSite"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 3) Backfill: one site per customer, named/located like the customer's oldest active farm
--    (customers with only archived farms use their oldest archived one).
INSERT INTO "FarmSite" ("id","customerId","name","coverPhotoUrl","divisionId","districtId","upazilaId","unionId","villageId","villageName","line1","locationLabel","updatedAt")
SELECT 'site-' || gen_random_uuid()::text, f."customerId", f."name", f."coverPhotoUrl", f."divisionId", f."districtId",
       f."upazilaId", f."unionId", f."villageId", f."villageName", f."line1", f."locationLabel", CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT ON ("customerId") *
  FROM "Farm"
  ORDER BY "customerId", active DESC, "createdAt" ASC
) f;

UPDATE "Farm" fm SET "siteId" = s."id" FROM "FarmSite" s WHERE s."customerId" = fm."customerId";

-- 4) Section uniqueness: one ACTIVE section per (site, type, sub type).
--    (Replaces the stricter per-type index so dairy + fattening can coexist.)
DROP INDEX IF EXISTS "Farm_customerId_type_active_key";
CREATE UNIQUE INDEX "Farm_site_type_subtype_active_key"
  ON "Farm" ("siteId", "type", COALESCE("subType", ''))
  WHERE active;

-- 5) Animals that were registered without a farm: attach to the customer's farm section
--    only when exactly ONE active section accepts the species (no guessing).
UPDATE "Animal" a
SET "farmId" = m."farmId"
FROM (
  SELECT a2."id" AS "animalId", min(f."id") AS "farmId"
  FROM "Animal" a2
  JOIN "AnimalSpecies" sp ON sp."id" = a2."speciesId"
  JOIN "Farm" f ON f."customerId" = a2."ownerId" AND f.active AND f."type" = ANY (sp."farmTypeCodes")
  WHERE a2."farmId" IS NULL AND a2."deletedAt" IS NULL AND a2."kind" = 'LARGE'
  GROUP BY a2."id"
  HAVING count(*) = 1
) m
WHERE a."id" = m."animalId";
