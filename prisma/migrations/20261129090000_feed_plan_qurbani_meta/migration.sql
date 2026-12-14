-- Per-animal Qurbani plans: kind, package, version number, who made it, and replay data.
ALTER TABLE "FeedRationPlan"
  ADD COLUMN "kind" VARCHAR(16),
  ADD COLUMN "packageKey" VARCHAR(16),
  ADD COLUMN "versionNo" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "source" VARCHAR(16) NOT NULL DEFAULT 'FARMER',
  ADD COLUMN "createdByUserId" TEXT,
  ADD COLUMN "meta" JSONB;

CREATE INDEX "FeedRationPlan_animalId_kind_status_idx" ON "FeedRationPlan"("animalId", "kind", "status");
