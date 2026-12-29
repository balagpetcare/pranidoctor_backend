-- INSTANT online-consultation permission: per-provider flag, admin-granted.
-- Default false = no INSTANT mode for anyone until an admin grants it.
-- This migration is LOCAL TEST DATABASE ONLY. It must never be run against production.

ALTER TABLE "ProviderPresence" ADD COLUMN "instantPermission" BOOLEAN NOT NULL DEFAULT false;
