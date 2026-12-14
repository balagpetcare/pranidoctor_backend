-- Audit trail for ration oversight (concentrate lock released / reinstated, notes, farmers' emergency changes).
-- Additive only: no existing table is altered.

CREATE TABLE "FeedOversightEvent" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "action" VARCHAR(32) NOT NULL,
  "actorKind" VARCHAR(16) NOT NULL DEFAULT 'SPECIALIST',
  "actorUserId" TEXT,
  "actorLabel" VARCHAR(160),
  "customerId" TEXT,
  "animalId" TEXT,
  "planId" TEXT,
  "reasonCode" VARCHAR(32),
  "noteBn" TEXT,
  "detail" JSONB,
  CONSTRAINT "FeedOversightEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FeedOversightEvent_animalId_createdAt_idx" ON "FeedOversightEvent"("animalId", "createdAt");
CREATE INDEX "FeedOversightEvent_customerId_createdAt_idx" ON "FeedOversightEvent"("customerId", "createdAt");
CREATE INDEX "FeedOversightEvent_action_createdAt_idx" ON "FeedOversightEvent"("action", "createdAt");
CREATE INDEX "FeedOversightEvent_createdAt_idx" ON "FeedOversightEvent"("createdAt");
