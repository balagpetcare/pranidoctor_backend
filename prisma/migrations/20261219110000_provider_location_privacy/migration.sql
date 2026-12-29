-- Provider location privacy and freshness fields. Additive, nullable/default-safe.
ALTER TABLE "ProviderPresence" ADD COLUMN IF NOT EXISTS "locationSharingConsentAt" TIMESTAMP(3);
ALTER TABLE "ProviderPresence" ADD COLUMN IF NOT EXISTS "lastGpsAt" TIMESTAMP(3);
