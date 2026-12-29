-- One section per farm TYPE (cattle, poultry, ...). Dairy / fattening / calf become animal GROUPS
-- (Animal.stage), poultry kinds become flocks. Nothing is deleted: merged sections are only deactivated,
-- rows that would clash with a unique key stay on the deactivated section.
-- TAKE A DATABASE BACKUP BEFORE RUNNING (pg_dump).

CREATE TEMP TABLE _sec_merge AS
SELECT f."id" AS secondary_id,
       first_value(f."id") OVER w AS primary_id
FROM "Farm" f
WHERE f.active AND f."siteId" IS NOT NULL
WINDOW w AS (PARTITION BY f."siteId", f."type" ORDER BY f."createdAt", f."id");
DELETE FROM _sec_merge WHERE secondary_id = primary_id;

-- Plain child tables.
UPDATE "Animal" t SET "farmId" = m.primary_id FROM _sec_merge m WHERE t."farmId" = m.secondary_id;
UPDATE "Flock" t SET "farmId" = m.primary_id FROM _sec_merge m WHERE t."farmId" = m.secondary_id;
UPDATE "FarmAttendance" t SET "farmId" = m.primary_id FROM _sec_merge m WHERE t."farmId" = m.secondary_id;
UPDATE "FarmChangeRequest" t SET "farmId" = m.primary_id FROM _sec_merge m WHERE t."farmId" = m.secondary_id;
UPDATE "FarmDailyLog" t SET "farmId" = m.primary_id FROM _sec_merge m WHERE t."farmId" = m.secondary_id;
UPDATE "FarmPayrollPayment" t SET "farmId" = m.primary_id FROM _sec_merge m WHERE t."farmId" = m.secondary_id;
UPDATE "FarmShed" t SET "farmId" = m.primary_id FROM _sec_merge m WHERE t."farmId" = m.secondary_id;
UPDATE "FarmTask" t SET "farmId" = m.primary_id FROM _sec_merge m WHERE t."farmId" = m.secondary_id;
UPDATE "FatteningBatch" t SET "farmId" = m.primary_id FROM _sec_merge m WHERE t."farmId" = m.secondary_id;

-- Tables with a unique key: move only rows that do not clash.
UPDATE "FarmLedgerEntry" t SET "farmId" = m.primary_id FROM _sec_merge m
WHERE t."farmId" = m.secondary_id
  AND NOT EXISTS (SELECT 1 FROM "FarmLedgerEntry" x WHERE x."farmId" = m.primary_id AND x."sourceKey" = t."sourceKey" AND t."sourceKey" IS NOT NULL);
UPDATE "FarmMember" t SET "farmId" = m.primary_id FROM _sec_merge m
WHERE t."farmId" = m.secondary_id
  AND NOT EXISTS (SELECT 1 FROM "FarmMember" x WHERE x."farmId" = m.primary_id AND x."phone" = t."phone");
UPDATE "FarmDayClose" t SET "farmId" = m.primary_id FROM _sec_merge m
WHERE t."farmId" = m.secondary_id
  AND NOT EXISTS (SELECT 1 FROM "FarmDayClose" x WHERE x."farmId" = m.primary_id AND x."day" = t."day");
UPDATE "FarmProfile" t SET "farmId" = m.primary_id FROM _sec_merge m
WHERE t."farmId" = m.secondary_id
  AND NOT EXISTS (SELECT 1 FROM "FarmProfile" x WHERE x."farmId" = m.primary_id);

-- Deactivate the merged sections first (partial unique index is on active rows), then widen the primary.
UPDATE "Farm" SET active = false, "updatedAt" = CURRENT_TIMESTAMP WHERE "id" IN (SELECT secondary_id FROM _sec_merge);
UPDATE "Farm" f SET "subType" = NULL,
       "name" = COALESCE((SELECT c."labelBn" FROM "FarmTypeConfig" c WHERE c."code" = f."type" AND c."parentCode" IS NULL), f."name"),
       "updatedAt" = CURRENT_TIMESTAMP
WHERE f."id" IN (SELECT DISTINCT primary_id FROM _sec_merge);
