-- Portal server-side sessions reuse user_sessions (channel ORG_PORTAL). Additive and idempotent.
ALTER TABLE "user_sessions" ADD COLUMN IF NOT EXISTS "organizationId" TEXT;
ALTER TABLE "user_sessions" ADD COLUMN IF NOT EXISTS "sidHash" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "user_sessions_sidHash_key" ON "user_sessions"("sidHash");
CREATE INDEX IF NOT EXISTS "user_sessions_organizationId_status_idx" ON "user_sessions"("organizationId", "status");
