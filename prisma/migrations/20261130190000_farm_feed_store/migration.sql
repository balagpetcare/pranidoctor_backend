-- Farm feed store: per-farm feed stock (own price, stock on hand) and its movement ledger. Additive, idempotent.
CREATE TABLE IF NOT EXISTS "FarmFeedStock" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "feedCode" VARCHAR(96) NOT NULL,
  "nameBn" VARCHAR(160) NOT NULL,
  "klass" VARCHAR(32),
  "priceTkPerKg" DECIMAL(10,2),
  "onHandKg" DECIMAL(12,3) NOT NULL DEFAULT 0,
  "reorderDays" INTEGER NOT NULL DEFAULT 5,
  "bagKg" DECIMAL(8,3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FarmFeedStock_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "FarmFeedStock_customerId_feedCode_key" ON "FarmFeedStock"("customerId", "feedCode");
CREATE INDEX IF NOT EXISTS "FarmFeedStock_customerId_isActive_idx" ON "FarmFeedStock"("customerId", "isActive");

CREATE TABLE IF NOT EXISTS "FarmFeedLedger" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "stockId" TEXT NOT NULL,
  "kind" VARCHAR(12) NOT NULL,
  "deltaKg" DECIMAL(12,3) NOT NULL,
  "unitPriceTk" DECIMAL(10,2),
  "totalTk" DECIMAL(12,2),
  "supplier" VARCHAR(120),
  "note" VARCHAR(300),
  "occurredOn" DATE NOT NULL,
  "idempotencyKey" VARCHAR(80),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FarmFeedLedger_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "FarmFeedLedger_customerId_idempotencyKey_key" ON "FarmFeedLedger"("customerId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "FarmFeedLedger_customerId_occurredOn_idx" ON "FarmFeedLedger"("customerId", "occurredOn");
CREATE INDEX IF NOT EXISTS "FarmFeedLedger_stockId_occurredOn_idx" ON "FarmFeedLedger"("stockId", "occurredOn");
DO $$ BEGIN
  ALTER TABLE "FarmFeedLedger" ADD CONSTRAINT "FarmFeedLedger_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "FarmFeedStock"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
