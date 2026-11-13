-- Service gallery images, customer ratings, admin-reviewed edits, and booking -> service link.
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'SERVICE_OFFERING_IMAGE';

ALTER TABLE "ProviderServiceOffering"
  ADD COLUMN "includes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "pendingEdit" JSONB,
  ADD COLUMN "pendingEditAt" TIMESTAMP(3),
  ADD COLUMN "pendingEditNote" TEXT,
  ADD COLUMN "ratingAvg" DECIMAL(3,2) NOT NULL DEFAULT 0,
  ADD COLUMN "ratingCount" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "ProviderServiceOffering_pendingEditAt_idx" ON "ProviderServiceOffering"("pendingEditAt");

CREATE TABLE "ProviderServiceImage" (
  "id" TEXT NOT NULL,
  "offeringId" TEXT NOT NULL,
  "uploadedFileId" TEXT NOT NULL,
  "isCover" BOOLEAN NOT NULL DEFAULT false,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "approval" "OfferingApproval" NOT NULL DEFAULT 'PENDING',
  "approvalNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProviderServiceImage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProviderServiceImage_uploadedFileId_key" ON "ProviderServiceImage"("uploadedFileId");
CREATE INDEX "ProviderServiceImage_offeringId_approval_sortOrder_idx" ON "ProviderServiceImage"("offeringId", "approval", "sortOrder");
CREATE INDEX "ProviderServiceImage_approval_idx" ON "ProviderServiceImage"("approval");
ALTER TABLE "ProviderServiceImage" ADD CONSTRAINT "ProviderServiceImage_offeringId_fkey"
  FOREIGN KEY ("offeringId") REFERENCES "ProviderServiceOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderServiceImage" ADD CONSTRAINT "ProviderServiceImage_uploadedFileId_fkey"
  FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ServiceRequest"
  ADD COLUMN "offeringId" TEXT,
  ADD COLUMN "offeringTitle" TEXT,
  ADD COLUMN "offeringPriceBdt" DECIMAL(12,2);
CREATE INDEX "ServiceRequest_offeringId_idx" ON "ServiceRequest"("offeringId");
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_offeringId_fkey"
  FOREIGN KEY ("offeringId") REFERENCES "ProviderServiceOffering"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "ProviderServiceReview" (
  "id" TEXT NOT NULL,
  "offeringId" TEXT NOT NULL,
  "serviceRequestId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "rating" INTEGER NOT NULL,
  "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "comment" VARCHAR(1000),
  "status" "ReviewStatus" NOT NULL DEFAULT 'APPROVED',
  "reply" VARCHAR(500),
  "repliedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProviderServiceReview_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProviderServiceReview_rating_check" CHECK ("rating" BETWEEN 1 AND 5)
);
CREATE UNIQUE INDEX "ProviderServiceReview_serviceRequestId_key" ON "ProviderServiceReview"("serviceRequestId");
CREATE INDEX "ProviderServiceReview_offeringId_status_createdAt_idx" ON "ProviderServiceReview"("offeringId", "status", "createdAt");
CREATE INDEX "ProviderServiceReview_customerId_idx" ON "ProviderServiceReview"("customerId");
ALTER TABLE "ProviderServiceReview" ADD CONSTRAINT "ProviderServiceReview_offeringId_fkey"
  FOREIGN KEY ("offeringId") REFERENCES "ProviderServiceOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderServiceReview" ADD CONSTRAINT "ProviderServiceReview_serviceRequestId_fkey"
  FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderServiceReview" ADD CONSTRAINT "ProviderServiceReview_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
