-- Farm daily logs, change requests (approval queue) and ledger.
CREATE TABLE "FarmDailyLog" (
  "id" TEXT NOT NULL,
  "farmId" TEXT NOT NULL,
  "kind" VARCHAR(10) NOT NULL,
  "animalId" TEXT,
  "shedId" TEXT,
  "stage" VARCHAR(16),
  "session" VARCHAR(8),
  "quantity" DECIMAL(10,3),
  "unit" VARCHAR(6),
  "asPerRation" BOOLEAN NOT NULL DEFAULT false,
  "title" VARCHAR(120),
  "note" VARCHAR(300),
  "loggedOn" DATE NOT NULL,
  "recordedByCustomerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "FarmDailyLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FarmDailyLog_farmId_loggedOn_idx" ON "FarmDailyLog"("farmId", "loggedOn");
CREATE INDEX "FarmDailyLog_animalId_idx" ON "FarmDailyLog"("animalId");
ALTER TABLE "FarmDailyLog" ADD CONSTRAINT "FarmDailyLog_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "FarmChangeRequest" (
  "id" TEXT NOT NULL,
  "farmId" TEXT NOT NULL,
  "kind" VARCHAR(16) NOT NULL,
  "animalId" TEXT,
  "payload" JSONB NOT NULL,
  "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
  "requestedByCustomerId" TEXT NOT NULL,
  "decidedByCustomerId" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionNote" VARCHAR(200),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FarmChangeRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FarmChangeRequest_farmId_status_idx" ON "FarmChangeRequest"("farmId", "status");
ALTER TABLE "FarmChangeRequest" ADD CONSTRAINT "FarmChangeRequest_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "FarmLedgerEntry" (
  "id" TEXT NOT NULL,
  "farmId" TEXT NOT NULL,
  "direction" VARCHAR(8) NOT NULL,
  "category" VARCHAR(16) NOT NULL,
  "amountTk" DECIMAL(12,2) NOT NULL,
  "occurredOn" DATE NOT NULL,
  "shedId" TEXT,
  "stage" VARCHAR(16),
  "animalId" TEXT,
  "counterparty" VARCHAR(120),
  "quantity" DECIMAL(12,3),
  "unit" VARCHAR(8),
  "unitPriceTk" DECIMAL(10,2),
  "note" VARCHAR(300),
  "recordedByCustomerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "FarmLedgerEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FarmLedgerEntry_farmId_occurredOn_idx" ON "FarmLedgerEntry"("farmId", "occurredOn");
CREATE INDEX "FarmLedgerEntry_farmId_category_idx" ON "FarmLedgerEntry"("farmId", "category");
ALTER TABLE "FarmLedgerEntry" ADD CONSTRAINT "FarmLedgerEntry_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
