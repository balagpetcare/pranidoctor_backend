ALTER TABLE "FarmLedgerEntry" ADD COLUMN "sourceKey" VARCHAR(80);
CREATE UNIQUE INDEX "FarmLedgerEntry_farmId_sourceKey_key" ON "FarmLedgerEntry"("farmId", "sourceKey");

CREATE TABLE "FarmDayClose" (
  "id" TEXT NOT NULL,
  "farmId" TEXT NOT NULL,
  "day" DATE NOT NULL,
  "summary" JSONB NOT NULL,
  "note" VARCHAR(300),
  "closedByCustomerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FarmDayClose_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FarmDayClose_farmId_day_key" ON "FarmDayClose"("farmId", "day");
ALTER TABLE "FarmDayClose" ADD CONSTRAINT "FarmDayClose_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
