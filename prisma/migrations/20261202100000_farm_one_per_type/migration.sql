-- One ACTIVE farm per (customer, type). Archived farms (active = false) do not count.
-- Pre-check on the live database found no conflicting rows (2026-12-02); the DO block
-- keeps the migration safe on other databases by failing loudly instead of dropping data.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Farm" WHERE active GROUP BY "customerId", "type" HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot add one-farm-per-type index: duplicate active farms exist. Archive extras (UPDATE "Farm" SET active = false ...) and re-run.';
  END IF;
END $$;

CREATE UNIQUE INDEX "Farm_customerId_type_active_key"
  ON "Farm" ("customerId", "type")
  WHERE active;
