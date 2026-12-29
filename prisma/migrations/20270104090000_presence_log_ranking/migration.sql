-- Presence heartbeat log for the online-consultation ranking engine (design 3.4).
-- Append-only: each row is one contiguous online segment of a provider (toggle ON → OFF).
-- Written by the presence service (setToggle / heartbeat / admin override).
-- This migration is LOCAL TEST DATABASE ONLY. It must never be run against production.

CREATE TABLE IF NOT EXISTS "ProviderPresenceLog" (
  "id" TEXT PRIMARY KEY,
  "kind" "ProviderKind" NOT NULL,
  "providerId" TEXT NOT NULL,
  "onlineAt" TIMESTAMPTZ NOT NULL,
  "offlineAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "ProviderPresenceLog_provider_time_idx"
  ON "ProviderPresenceLog" ("kind", "providerId", "onlineAt");

CREATE INDEX IF NOT EXISTS "ProviderPresenceLog_offline_idx"
  ON "ProviderPresenceLog" ("offlineAt");

ALTER TABLE "ProviderPresence" ADD COLUMN "presenceSegmentOpenedAt" TIMESTAMPTZ;
ALTER TABLE "ProviderPresence" ADD COLUMN "presenceSegmentClosedAt" TIMESTAMPTZ;
