-- Service catalog (enterprise): category tree, default media, provider video.

ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'SERVICE_OFFERING_VIDEO';

ALTER TABLE "ServiceCatalogItem"
  ALTER COLUMN "description" TYPE VARCHAR(1000),
  ADD COLUMN "includes" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "archivedAt" TIMESTAMP(3);

CREATE TABLE "CatalogCategory" (
  "id" TEXT NOT NULL,
  "parentId" TEXT,
  "key" VARCHAR(64) NOT NULL,
  "nameBn" VARCHAR(80) NOT NULL,
  "description" VARCHAR(300),
  "icon" VARCHAR(40),
  "speciesTrack" VARCHAR(24),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CatalogCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CatalogCategory_key_key" ON "CatalogCategory"("key");
CREATE INDEX "CatalogCategory_parentId_sortOrder_idx" ON "CatalogCategory"("parentId", "sortOrder");
ALTER TABLE "CatalogCategory" ADD CONSTRAINT "CatalogCategory_parentId_fkey"
  FOREIGN KEY ("parentId") REFERENCES "CatalogCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ServiceCatalogCategory" (
  "catalogId" TEXT NOT NULL,
  "categoryId" TEXT NOT NULL,
  CONSTRAINT "ServiceCatalogCategory_pkey" PRIMARY KEY ("catalogId", "categoryId")
);
CREATE INDEX "ServiceCatalogCategory_categoryId_idx" ON "ServiceCatalogCategory"("categoryId");
ALTER TABLE "ServiceCatalogCategory" ADD CONSTRAINT "ServiceCatalogCategory_catalogId_fkey"
  FOREIGN KEY ("catalogId") REFERENCES "ServiceCatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceCatalogCategory" ADD CONSTRAINT "ServiceCatalogCategory_categoryId_fkey"
  FOREIGN KEY ("categoryId") REFERENCES "CatalogCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ServiceCatalogMedia" (
  "id" TEXT NOT NULL,
  "catalogId" TEXT NOT NULL,
  "kind" "MediaKind" NOT NULL,
  "uploadedFileId" TEXT,
  "mediaAssetId" TEXT,
  "isCover" BOOLEAN NOT NULL DEFAULT false,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceCatalogMedia_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ServiceCatalogMedia_uploadedFileId_key" ON "ServiceCatalogMedia"("uploadedFileId");
CREATE UNIQUE INDEX "ServiceCatalogMedia_mediaAssetId_key" ON "ServiceCatalogMedia"("mediaAssetId");
CREATE INDEX "ServiceCatalogMedia_catalogId_kind_sortOrder_idx" ON "ServiceCatalogMedia"("catalogId", "kind", "sortOrder");
ALTER TABLE "ServiceCatalogMedia" ADD CONSTRAINT "ServiceCatalogMedia_catalogId_fkey"
  FOREIGN KEY ("catalogId") REFERENCES "ServiceCatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceCatalogMedia" ADD CONSTRAINT "ServiceCatalogMedia_uploadedFileId_fkey"
  FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceCatalogMedia" ADD CONSTRAINT "ServiceCatalogMedia_mediaAssetId_fkey"
  FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceCatalogMedia" ADD CONSTRAINT "ServiceCatalogMedia_one_source_chk"
  CHECK (("uploadedFileId" IS NOT NULL) <> ("mediaAssetId" IS NOT NULL));

CREATE TABLE "ProviderServiceVideo" (
  "id" TEXT NOT NULL,
  "offeringId" TEXT NOT NULL,
  "mediaAssetId" TEXT NOT NULL,
  "approval" "OfferingApproval" NOT NULL DEFAULT 'PENDING',
  "approvalNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProviderServiceVideo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProviderServiceVideo_offeringId_key" ON "ProviderServiceVideo"("offeringId");
CREATE UNIQUE INDEX "ProviderServiceVideo_mediaAssetId_key" ON "ProviderServiceVideo"("mediaAssetId");
CREATE INDEX "ProviderServiceVideo_approval_idx" ON "ProviderServiceVideo"("approval");
ALTER TABLE "ProviderServiceVideo" ADD CONSTRAINT "ProviderServiceVideo_offeringId_fkey"
  FOREIGN KEY ("offeringId") REFERENCES "ProviderServiceOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderServiceVideo" ADD CONSTRAINT "ProviderServiceVideo_mediaAssetId_fkey"
  FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Root categories (animal groups) and the practice track each one belongs to.
INSERT INTO "CatalogCategory" ("id","key","nameBn","speciesTrack","sortOrder","updatedAt") VALUES
  ('cat_cattle','cattle','গরু','cattle_goat',10,CURRENT_TIMESTAMP),
  ('cat_goat','goat','ছাগল','cattle_goat',20,CURRENT_TIMESTAMP),
  ('cat_duck','duck','হাঁস','poultry_duck',30,CURRENT_TIMESTAMP),
  ('cat_chicken','chicken','মুরগি','poultry_duck',40,CURRENT_TIMESTAMP),
  ('cat_pet','pet','পোষা প্রাণী','pet',50,CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;

-- Backfill: place every existing catalog item under the roots that match its species tracks.
INSERT INTO "ServiceCatalogCategory" ("catalogId","categoryId")
SELECT i."id", c."id"
FROM "ServiceCatalogItem" i
JOIN "CatalogCategory" c ON c."parentId" IS NULL AND c."speciesTrack" = ANY (i."species")
ON CONFLICT DO NOTHING;
