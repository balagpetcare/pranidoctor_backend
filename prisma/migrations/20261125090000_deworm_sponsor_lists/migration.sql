-- Backend-only brand priority lists for the deworming engine. Idempotent, additive.
CREATE TABLE IF NOT EXISTS "DewormSponsorList" (
  "id" TEXT NOT NULL,
  "genericKey" VARCHAR(160) NOT NULL,
  "dosageForm" VARCHAR(24) NOT NULL,
  "speciesFamily" VARCHAR(24) NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "effectiveFrom" DATE,
  "effectiveUntil" DATE,
  "noteInternal" TEXT,
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DewormSponsorList_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DewormSponsorList_genericKey_dosageForm_speciesFamily_key"
  ON "DewormSponsorList"("genericKey","dosageForm","speciesFamily");

CREATE TABLE IF NOT EXISTS "DewormSponsorEntry" (
  "id" TEXT NOT NULL,
  "listId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "rank" INTEGER NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DewormSponsorEntry_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DewormSponsorEntry_listId_productId_key" ON "DewormSponsorEntry"("listId","productId");
CREATE INDEX IF NOT EXISTS "DewormSponsorEntry_productId_idx" ON "DewormSponsorEntry"("productId");
DO $$ BEGIN
  ALTER TABLE "DewormSponsorEntry" ADD CONSTRAINT "DewormSponsorEntry_listId_fkey" FOREIGN KEY ("listId") REFERENCES "DewormSponsorList"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "DewormSponsorEntry" ADD CONSTRAINT "DewormSponsorEntry_productId_fkey" FOREIGN KEY ("productId") REFERENCES "DewormProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
