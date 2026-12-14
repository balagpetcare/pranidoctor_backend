-- Shop product catalogue (additive only: 7 new tables; nothing existing is changed).
-- Written by hand because the offline machine cannot run the Prisma schema engine. Matches schema.prisma.

-- CreateTable
CREATE TABLE "CatalogProductCategory" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "parentId" TEXT,
    "nameEn" VARCHAR(160) NOT NULL,
    "nameBn" VARCHAR(160),
    "scope" VARCHAR(24),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProductCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProduct" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "nameEn" VARCHAR(300) NOT NULL,
    "nameBn" VARCHAR(300),
    "brand" VARCHAR(200),
    "manufacturer" VARCHAR(200),
    "categoryId" TEXT,
    "audience" VARCHAR(16),
    "originTag" VARCHAR(24),
    "description" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductVariant" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "productId" TEXT NOT NULL,
    "name" VARCHAR(300) NOT NULL,
    "sku" VARCHAR(80),
    "packSize" VARCHAR(60),
    "packUnit" VARCHAR(24),
    "strength" VARCHAR(120),
    "sellPriceBdt" DECIMAL(12,2),
    "stockStatus" VARCHAR(24),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProductVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductSource" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "siteName" VARCHAR(120) NOT NULL,
    "url" VARCHAR(600) NOT NULL,
    "sourceProductId" VARCHAR(120),
    "priceBdt" DECIMAL(12,2),
    "origPriceBdt" DECIMAL(12,2),
    "availability" VARCHAR(40),
    "lastSeenAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProductSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductPrice" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "priceBdt" DECIMAL(12,2) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogProductPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductImage" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "sourceUrl" VARCHAR(1000) NOT NULL,
    "storageStatus" VARCHAR(16) NOT NULL DEFAULT 'SOURCE_ONLY',
    "r2Key" VARCHAR(300),
    "publicUrl" VARCHAR(1000),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isCover" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProductImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductAudit" (
    "id" TEXT NOT NULL,
    "productId" TEXT,
    "entity" VARCHAR(24) NOT NULL,
    "entityId" VARCHAR(64),
    "action" VARCHAR(24) NOT NULL,
    "changes" JSONB,
    "actorId" VARCHAR(64),
    "actorEmail" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogProductAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CatalogProductCategory_parentId_sortOrder_idx" ON "CatalogProductCategory"("parentId", "sortOrder");
CREATE UNIQUE INDEX "CatalogProductCategory_code_key" ON "CatalogProductCategory"("code");
CREATE UNIQUE INDEX "CatalogProduct_code_key" ON "CatalogProduct"("code");
CREATE INDEX "CatalogProduct_categoryId_idx" ON "CatalogProduct"("categoryId");
CREATE INDEX "CatalogProduct_nameEn_idx" ON "CatalogProduct"("nameEn");
CREATE INDEX "CatalogProduct_brand_idx" ON "CatalogProduct"("brand");
CREATE INDEX "CatalogProduct_archivedAt_idx" ON "CatalogProduct"("archivedAt");
CREATE UNIQUE INDEX "CatalogProductVariant_code_key" ON "CatalogProductVariant"("code");
CREATE INDEX "CatalogProductVariant_productId_idx" ON "CatalogProductVariant"("productId");
CREATE UNIQUE INDEX "CatalogProductSource_productId_url_key" ON "CatalogProductSource"("productId", "url");
CREATE INDEX "CatalogProductSource_siteName_idx" ON "CatalogProductSource"("siteName");
CREATE INDEX "CatalogProductPrice_sourceId_recordedAt_idx" ON "CatalogProductPrice"("sourceId", "recordedAt");
CREATE INDEX "CatalogProductImage_productId_sortOrder_idx" ON "CatalogProductImage"("productId", "sortOrder");
CREATE INDEX "CatalogProductAudit_productId_createdAt_idx" ON "CatalogProductAudit"("productId", "createdAt");

-- AddForeignKey
ALTER TABLE "CatalogProductCategory" ADD CONSTRAINT "CatalogProductCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CatalogProductCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CatalogProduct" ADD CONSTRAINT "CatalogProduct_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CatalogProductCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CatalogProductVariant" ADD CONSTRAINT "CatalogProductVariant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogProductSource" ADD CONSTRAINT "CatalogProductSource_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogProductSource" ADD CONSTRAINT "CatalogProductSource_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "CatalogProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CatalogProductPrice" ADD CONSTRAINT "CatalogProductPrice_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CatalogProductSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogProductImage" ADD CONSTRAINT "CatalogProductImage_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CatalogProductImage" ADD CONSTRAINT "CatalogProductImage_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "CatalogProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
