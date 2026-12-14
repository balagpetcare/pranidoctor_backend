-- Production stage of an animal + append-only stage history.
ALTER TABLE "Animal" ADD COLUMN "stage" VARCHAR(16), ADD COLUMN "stageSince" DATE;

CREATE TABLE "AnimalStageEvent" (
  "id" TEXT NOT NULL,
  "animalId" TEXT NOT NULL,
  "stage" VARCHAR(16) NOT NULL,
  "fromStage" VARCHAR(16),
  "setOn" DATE NOT NULL,
  "source" VARCHAR(12) NOT NULL DEFAULT 'OWNER',
  "note" VARCHAR(200),
  "recordedByCustomerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "AnimalStageEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AnimalStageEvent_animalId_setOn_idx" ON "AnimalStageEvent"("animalId", "setOn");
ALTER TABLE "AnimalStageEvent" ADD CONSTRAINT "AnimalStageEvent_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
