-- Product content fields, match review flags and many-to-many categories. Additive only.
ALTER TABLE "CatalogProduct"
  ADD COLUMN "shortDescription" TEXT,
  ADD COLUMN "longDescription" TEXT,
  ADD COLUMN "uses" TEXT,
  ADD COLUMN "ingredients" TEXT,
  ADD COLUMN "instructions" TEXT,
  ADD COLUMN "warnings" TEXT,
  ADD COLUMN "contraindications" TEXT,
  ADD COLUMN "contentMeta" JSONB,
  ADD COLUMN "contentVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "matchMethod" VARCHAR(80),
  ADD COLUMN "matchConfidence" VARCHAR(8),
  ADD COLUMN "needsReview" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "CatalogProduct_needsReview_idx" ON "CatalogProduct"("needsReview");

CREATE TABLE "CatalogProductCategoryLink" (
  "productId" TEXT NOT NULL,
  "categoryId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CatalogProductCategoryLink_pkey" PRIMARY KEY ("productId","categoryId")
);
CREATE INDEX "CatalogProductCategoryLink_categoryId_idx" ON "CatalogProductCategoryLink"("categoryId");
ALTER TABLE "CatalogProductCategoryLink" ADD CONSTRAINT "CatalogProductCategoryLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogProductCategoryLink" ADD CONSTRAINT "CatalogProductCategoryLink_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CatalogProductCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
