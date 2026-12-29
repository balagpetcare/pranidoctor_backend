-- Admin customer directory at 10-15 million accounts.
--
-- On a large live database, create these indexes by hand first with CREATE INDEX CONCURRENTLY (same names):
-- IF NOT EXISTS then turns this file into a no-op. Plain CREATE INDEX blocks sign-ups while it runs.

-- 1. Keyset paging: newest first, optionally by role and/or status. The three old single-purpose indexes are
--    prefixes of the new ones, so they are dropped instead of being maintained twice.
CREATE INDEX IF NOT EXISTS "User_createdAt_id_idx" ON "User"("createdAt", "id");
CREATE INDEX IF NOT EXISTS "User_role_createdAt_id_idx" ON "User"("role", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "User_status_createdAt_id_idx" ON "User"("status", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "User_role_status_createdAt_id_idx" ON "User"("role", "status", "createdAt", "id");
DROP INDEX IF EXISTS "User_role_idx";
DROP INDEX IF EXISTS "User_status_idx";
DROP INDEX IF EXISTS "User_role_status_idx";

-- 2. "Contains" search on name, phone and email. pg_trgm splits Bengali words at every vowel sign, which leaves most
--    Bengali names without a usable trigram, so the grams are cut here by character and work for every script.
CREATE OR REPLACE FUNCTION pd_text_grams(input TEXT) RETURNS TEXT[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT COALESCE(array_agg(DISTINCT substr(s.v, i, 3)), '{}'::TEXT[])
  FROM (SELECT lower(COALESCE(input, '')) AS v) s, generate_series(1, length(s.v) - 2) AS i
$$;

CREATE INDEX IF NOT EXISTS "User_phone_grams_idx" ON "User" USING GIN (pd_text_grams("phone"));
CREATE INDEX IF NOT EXISTS "User_email_grams_idx" ON "User" USING GIN (pd_text_grams("email"));
CREATE INDEX IF NOT EXISTS "CustomerProfile_displayName_grams_idx" ON "CustomerProfile" USING GIN (pd_text_grams("displayName"));
