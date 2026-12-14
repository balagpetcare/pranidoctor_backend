-- Media (photos, videos, documents) of the প্রাণী ডাক্তার products. Additive, idempotent.
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'ADMIN_PD_PRODUCT_IMAGE';
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'ADMIN_PD_PRODUCT_VIDEO';
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'ADMIN_PD_PRODUCT_DOCUMENT';

CREATE TABLE IF NOT EXISTS "PdCatalogProductMedia" (
  "id" TEXT NOT NULL,
  "productCode" VARCHAR(64) NOT NULL,
  "kind" VARCHAR(12) NOT NULL,
  "fileId" TEXT NOT NULL,
  "titleBn" VARCHAR(200),
  "captionBn" VARCHAR(500),
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "isCover" BOOLEAN NOT NULL DEFAULT false,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PdCatalogProductMedia_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PdCatalogProductMedia_productCode_sortOrder_idx" ON "PdCatalogProductMedia"("productCode", "sortOrder");
CREATE INDEX IF NOT EXISTS "PdCatalogProductMedia_fileId_idx" ON "PdCatalogProductMedia"("fileId");
