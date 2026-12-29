-- Portal admin control centre: admin-set portal passwords and admin-assisted ("access takeover") portal sessions.
--
-- Additive only. One new table; no existing column, index or type is changed or dropped.
--
-- The three new audit actions (`ADMIN_SET_PORTAL_PASSWORD`, `ADMIN_PORTAL_ACCESS_START`,
-- `ADMIN_PORTAL_ACCESS_END`) need no DDL: `AdminAuditEvent.action` is a `VARCHAR(64)`, not an enum, so a new action
-- is a new string value rather than a type change.
--
-- No foreign keys on the new table on purpose — it is an audit-and-lifecycle record (like `PortalAccessEvent`), and a
-- cascade delete would erase the trace of an administrator having assisted a session.

-- CreateTable
CREATE TABLE "PortalAccessTakeoverGrant" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "organizationId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "memberUserId" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "handoffHash" TEXT,
    "handoffExpiresAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "sessionSidHash" TEXT,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endedBy" VARCHAR(16),
    "endedById" TEXT,

    CONSTRAINT "PortalAccessTakeoverGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalAccessTakeoverGrant_handoffHash_key" ON "PortalAccessTakeoverGrant"("handoffHash");

-- CreateIndex
CREATE UNIQUE INDEX "PortalAccessTakeoverGrant_sessionSidHash_key" ON "PortalAccessTakeoverGrant"("sessionSidHash");

-- CreateIndex
CREATE INDEX "PortalAccessTakeoverGrant_organizationId_createdAt_idx" ON "PortalAccessTakeoverGrant"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "PortalAccessTakeoverGrant_adminUserId_createdAt_idx" ON "PortalAccessTakeoverGrant"("adminUserId", "createdAt");

-- CreateIndex
CREATE INDEX "PortalAccessTakeoverGrant_memberId_createdAt_idx" ON "PortalAccessTakeoverGrant"("memberId", "createdAt");

-- CreateIndex
CREATE INDEX "PortalAccessTakeoverGrant_memberUserId_createdAt_idx" ON "PortalAccessTakeoverGrant"("memberUserId", "createdAt");
