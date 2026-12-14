-- Supplier-specific COA and batch-level nutritional specs for feed ingredients.
-- Additive only: no existing table is altered. The ingredient's own numbers stay the default; a spec overrides only what its COA reports.

CREATE TABLE "FeedIngredientSpec" (
  "id" TEXT NOT NULL,
  "ingredientCode" VARCHAR(96) NOT NULL,
  "scope" VARCHAR(16) NOT NULL,
  "supplierCode" VARCHAR(64) NOT NULL,
  "supplierName" VARCHAR(200) NOT NULL,
  "batchNo" VARCHAR(64),
  "batchKey" VARCHAR(64) NOT NULL DEFAULT '',
  "composition" JSONB NOT NULL,
  "coaRef" VARCHAR(200) NOT NULL,
  "analysedOn" VARCHAR(10),
  "validFrom" VARCHAR(10),
  "validUntil" VARCHAR(10),
  "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  "note" TEXT,
  "createdByUserId" TEXT,
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FeedIngredientSpec_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FeedIngredientSpec_ingredientCode_scope_supplierCode_batchKey_key" ON "FeedIngredientSpec"("ingredientCode", "scope", "supplierCode", "batchKey");
CREATE INDEX "FeedIngredientSpec_ingredientCode_status_idx" ON "FeedIngredientSpec"("ingredientCode", "status");
