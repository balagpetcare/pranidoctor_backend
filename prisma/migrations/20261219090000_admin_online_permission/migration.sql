ALTER TABLE "ProviderPresence" ADD COLUMN "adminOnlineAllowed" BOOLEAN NOT NULL DEFAULT false;

-- Preserve existing presence permissions during rollout. New permissions require an admin grant.
UPDATE "ProviderPresence" SET "adminOnlineAllowed" = true;
