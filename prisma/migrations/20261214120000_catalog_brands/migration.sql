-- Brands for the shop catalogue (additive only: one new table and one new nullable column).
-- Hand-written to match schema.prisma. Existing product rows keep their "brand" text; run the
-- backfill script afterwards to create brands from it and link the products.

-- CreateTable
CREATE TABLE "CatalogBrand" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "nameKey" VARCHAR(200) NOT NULL,
    "nameBn" VARCHAR(200),
    "website" VARCHAR(300),
    "logoUrl" VARCHAR(1000),
    "notes" VARCHAR(1000),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogBrand_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "CatalogProduct" ADD COLUMN "brandId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "CatalogBrand_nameKey_key" ON "CatalogBrand"("nameKey");
CREATE INDEX "CatalogBrand_isActive_idx" ON "CatalogBrand"("isActive");
CREATE INDEX "CatalogProduct_brandId_idx" ON "CatalogProduct"("brandId");

-- AddForeignKey
ALTER TABLE "CatalogProduct" ADD CONSTRAINT "CatalogProduct_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "CatalogBrand"("id") ON DELETE SET NULL ON UPDATE CASCADE;
