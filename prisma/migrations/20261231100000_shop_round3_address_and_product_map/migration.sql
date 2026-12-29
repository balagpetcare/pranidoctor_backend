-- Shop round 3: additive only. Nothing is dropped or rewritten.

-- F7: a place the customer chose on the map, and a city-corporation address with a typed ward.
ALTER TABLE "ShopAddress" ADD COLUMN "latitude" DOUBLE PRECISION;
ALTER TABLE "ShopAddress" ADD COLUMN "longitude" DOUBLE PRECISION;
ALTER TABLE "ShopAddress" ADD COLUMN "accuracyM" DOUBLE PRECISION;
ALTER TABLE "ShopAddress" ADD COLUMN "locationTakenAt" TIMESTAMP(3);
ALTER TABLE "ShopAddress" ADD COLUMN "cityCorporation" VARCHAR(40);
ALTER TABLE "ShopAddress" ADD COLUMN "wardNo" VARCHAR(8);

-- B3: per-product department override for source categories that mix medicines and care items.
CREATE TABLE "ShopProductMap" (
    "productId" VARCHAR(64) NOT NULL,
    "departmentKey" VARCHAR(48) NOT NULL,
    "subDepartmentKey" VARCHAR(64),
    "reason" VARCHAR(160),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ShopProductMap_pkey" PRIMARY KEY ("productId")
);
CREATE INDEX "ShopProductMap_departmentKey_idx" ON "ShopProductMap"("departmentKey");

-- A4: indexes the paged listing query reads.
CREATE INDEX "CatalogProductVariant_isActive_sellPriceBdt_idx" ON "CatalogProductVariant"("isActive", "sellPriceBdt");
CREATE INDEX "CatalogMedicineVariant_priceSellBdt_idx" ON "CatalogMedicineVariant"("priceSellBdt");
CREATE INDEX "CatalogProduct_isActive_archivedAt_idx" ON "CatalogProduct"("isActive", "archivedAt");
CREATE INDEX "CatalogProductImage_productId_isCover_idx" ON "CatalogProductImage"("productId", "isCover");
