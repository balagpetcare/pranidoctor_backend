-- Chat mute and block (user-to-user) for the telemedicine inbox.
-- Additive only: two new tables with their indexes. No existing table or row is touched.
-- IF NOT EXISTS keeps this safe to re-run if the tables were created by an earlier `db push`.
CREATE TABLE IF NOT EXISTS "ChatMute" (
    "id" TEXT NOT NULL,
    "muterUserId" TEXT NOT NULL,
    "mutedUserId" TEXT NOT NULL,
    "mutedUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatMute_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ChatBlock" (
    "id" TEXT NOT NULL,
    "blockerUserId" TEXT NOT NULL,
    "blockedUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatBlock_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ChatMute_mutedUserId_idx" ON "ChatMute"("mutedUserId");
CREATE UNIQUE INDEX IF NOT EXISTS "ChatMute_muterUserId_mutedUserId_key" ON "ChatMute"("muterUserId", "mutedUserId");

CREATE INDEX IF NOT EXISTS "ChatBlock_blockedUserId_idx" ON "ChatBlock"("blockedUserId");
CREATE UNIQUE INDEX IF NOT EXISTS "ChatBlock_blockerUserId_blockedUserId_key" ON "ChatBlock"("blockerUserId", "blockedUserId");
