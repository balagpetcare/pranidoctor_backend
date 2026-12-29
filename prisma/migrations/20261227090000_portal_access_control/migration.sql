-- Portal access control: one-time password-reset tokens, invitation withdrawal/resend, and the audit actions the
-- new flows write. Purely additive: no existing column, row or enum value is changed or removed.

-- Password reset for external portal users. Only the sha256 of the token is stored; `usedAt` makes it single-use.
CREATE TABLE "PortalPasswordReset" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "ipHash" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalPasswordReset_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PortalPasswordReset_tokenHash_key" ON "PortalPasswordReset"("tokenHash");
CREATE INDEX "PortalPasswordReset_userId_createdAt_idx" ON "PortalPasswordReset"("userId", "createdAt");
CREATE INDEX "PortalPasswordReset_ipHash_createdAt_idx" ON "PortalPasswordReset"("ipHash", "createdAt");

ALTER TABLE "PortalPasswordReset"
    ADD CONSTRAINT "PortalPasswordReset_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invitation lifecycle: withdrawal, resend counter, and when the link last went out. `expiresAt` already existed,
-- so an invitation's expiry can be shown to the admin and to the organisation owner without a join.
ALTER TABLE "OrganizationInvite"
    ADD COLUMN "revokedAt" TIMESTAMP(3),
    ADD COLUMN "revokedById" TEXT,
    ADD COLUMN "sendCount" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "lastSentAt" TIMESTAMP(3);

-- Audit actions for the two new flows. `IF NOT EXISTS` keeps the migration re-runnable on a database that already
-- carries one of the values.
ALTER TYPE "AuthAuditAction" ADD VALUE IF NOT EXISTS 'PASSWORD_RESET_REQUESTED';
ALTER TYPE "AuthAuditAction" ADD VALUE IF NOT EXISTS 'PASSWORD_RESET_COMPLETED';
ALTER TYPE "AuthAuditAction" ADD VALUE IF NOT EXISTS 'ADMIN_STEP_UP_OK';
ALTER TYPE "AuthAuditAction" ADD VALUE IF NOT EXISTS 'ADMIN_STEP_UP_FAIL';
