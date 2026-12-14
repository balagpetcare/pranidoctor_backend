-- Prani Doctor own-product catalogue: one table for the products, one for their change log.
-- Additive only. No existing table is altered; the old Setting row `feed.pd.products` stays untouched.

CREATE TABLE "PdCatalogProduct" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "nameBn" VARCHAR(200) NOT NULL,
  "nameEn" VARCHAR(200) NOT NULL,
  "taglineBn" VARCHAR(300),
  "category" VARCHAR(32) NOT NULL,
  "kind" VARCHAR(16) NOT NULL DEFAULT 'CATALOG',
  "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  "vetStatus" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
  "priceTkPerKg" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "costTkPerKg" DECIMAL(10,2),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "profile" JSONB NOT NULL,
  "archivedAt" TIMESTAMP(3),
  "createdByUserId" TEXT,
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PdCatalogProduct_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PdCatalogProduct_code_key" ON "PdCatalogProduct"("code");
CREATE INDEX "PdCatalogProduct_archivedAt_category_status_idx" ON "PdCatalogProduct"("archivedAt", "category", "status");
CREATE INDEX "PdCatalogProduct_archivedAt_kind_idx" ON "PdCatalogProduct"("archivedAt", "kind");
CREATE INDEX "PdCatalogProduct_archivedAt_vetStatus_idx" ON "PdCatalogProduct"("archivedAt", "vetStatus");
CREATE INDEX "PdCatalogProduct_nameEn_idx" ON "PdCatalogProduct"("nameEn");
CREATE INDEX "PdCatalogProduct_updatedAt_idx" ON "PdCatalogProduct"("updatedAt");

CREATE TABLE "PdCatalogProductAudit" (
  "id" TEXT NOT NULL,
  "productCode" VARCHAR(64) NOT NULL,
  "action" VARCHAR(16) NOT NULL,
  "revision" INTEGER NOT NULL,
  "actorUserId" TEXT,
  "reason" TEXT,
  "changedFields" JSONB NOT NULL,
  "before" JSONB,
  "after" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PdCatalogProductAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PdCatalogProductAudit_productCode_createdAt_idx" ON "PdCatalogProductAudit"("productCode", "createdAt");
CREATE INDEX "PdCatalogProductAudit_createdAt_idx" ON "PdCatalogProductAudit"("createdAt");
