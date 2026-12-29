-- Publication is opt-in. This migration creates no public records.
CREATE TABLE "PublicGuideListing" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "postId" TEXT NOT NULL UNIQUE REFERENCES "ContentPost"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "locale" VARCHAR(2) NOT NULL,
  "authorDisplayName" TEXT NOT NULL,
  "reviewerDisplayName" TEXT NOT NULL,
  "reviewedAt" TIMESTAMP(3),
  "isApproved" BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX "PublicGuideListing_isApproved_locale_idx" ON "PublicGuideListing"("isApproved", "locale");
CREATE TABLE "PublicStationListing" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "semenProviderId" TEXT NOT NULL UNIQUE REFERENCES "SemenProvider"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "areaId" TEXT,
  "areaLabelBn" TEXT,
  "areaLabelEn" TEXT,
  "summaryBn" TEXT,
  "summaryEn" TEXT,
  "imageUrl" TEXT,
  "isApproved" BOOLEAN NOT NULL DEFAULT false,
  "publishedAt" TIMESTAMP(3)
);
CREATE INDEX "PublicStationListing_isApproved_areaId_idx" ON "PublicStationListing"("isApproved", "areaId");
CREATE TABLE "PublicBullListing" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "semenBullId" TEXT NOT NULL UNIQUE REFERENCES "SemenBull"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "summaryBn" TEXT,
  "summaryEn" TEXT,
  "isApproved" BOOLEAN NOT NULL DEFAULT false,
  "publishedAt" TIMESTAMP(3)
);
CREATE INDEX "PublicBullListing_isApproved_idx" ON "PublicBullListing"("isApproved");
CREATE TABLE "PublicProductListing" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "productId" TEXT NOT NULL UNIQUE REFERENCES "CatalogProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "summaryBn" TEXT,
  "summaryEn" TEXT,
  "descriptionBn" TEXT,
  "descriptionEn" TEXT,
  "imageUrl" TEXT,
  "packageBn" TEXT,
  "packageEn" TEXT,
  "isApproved" BOOLEAN NOT NULL DEFAULT false,
  "publishedAt" TIMESTAMP(3)
);
CREATE INDEX "PublicProductListing_isApproved_idx" ON "PublicProductListing"("isApproved");
