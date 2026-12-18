CREATE TABLE "LegacyProviderServiceReview" (
  "id" TEXT NOT NULL,
  "source" VARCHAR(40) NOT NULL,
  "sourceId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "baselineHash" VARCHAR(64) NOT NULL,
  "origin" VARCHAR(32) NOT NULL,
  "status" "OfferingApproval" NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LegacyProviderServiceReview_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LegacyProviderServiceReview_source_sourceId_key" ON "LegacyProviderServiceReview"("source", "sourceId");
CREATE INDEX "LegacyProviderServiceReview_status_submittedAt_idx" ON "LegacyProviderServiceReview"("status", "submittedAt");
CREATE INDEX "LegacyProviderServiceReview_source_providerId_idx" ON "LegacyProviderServiceReview"("source", "providerId");
