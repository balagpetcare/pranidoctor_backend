CREATE TABLE "AnimalIdentifier" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "normalizedValue" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hiddenAt" TIMESTAMP(3),
    CONSTRAINT "AnimalIdentifier_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AnimalIdentifier_animalId_fkey" FOREIGN KEY ("animalId")
      REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AnimalIdentifier_kind_check" CHECK ("kind" IN ('EAR_TAG', 'RFID', 'FARM_CODE', 'OTHER'))
);
CREATE INDEX "AnimalIdentifier_animalId_hiddenAt_idx" ON "AnimalIdentifier"("animalId", "hiddenAt");
CREATE INDEX "AnimalIdentifier_ownerId_kind_normalizedValue_idx" ON "AnimalIdentifier"("ownerId", "kind", "normalizedValue");
CREATE UNIQUE INDEX "AnimalIdentifier_active_unique" ON "AnimalIdentifier"("ownerId", "kind", "normalizedValue") WHERE "hiddenAt" IS NULL;
