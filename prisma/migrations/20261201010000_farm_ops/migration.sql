-- Farm operations: enterprise profile, sheds, members (roles), tasks.
CREATE TABLE "FarmProfile" (
  "farmId" TEXT NOT NULL,
  "capacityHead" INTEGER,
  "ownership" VARCHAR(12),
  "licenseNo" VARCHAR(60),
  "waterSource" VARCHAR(24),
  "feedSource" VARCHAR(24),
  "note" VARCHAR(300),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FarmProfile_pkey" PRIMARY KEY ("farmId")
);

CREATE TABLE "FarmShed" (
  "id" TEXT NOT NULL,
  "farmId" TEXT NOT NULL,
  "name" VARCHAR(60) NOT NULL,
  "capacityHead" INTEGER,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FarmShed_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FarmMember" (
  "id" TEXT NOT NULL,
  "farmId" TEXT NOT NULL,
  "phone" VARCHAR(20) NOT NULL,
  "displayName" VARCHAR(80),
  "customerId" TEXT,
  "role" VARCHAR(10) NOT NULL,
  "status" VARCHAR(10) NOT NULL DEFAULT 'INVITED',
  "invitedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FarmMember_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FarmTask" (
  "id" TEXT NOT NULL,
  "farmId" TEXT NOT NULL,
  "animalId" TEXT,
  "shedId" TEXT,
  "title" VARCHAR(160) NOT NULL,
  "detail" VARCHAR(400),
  "dueOn" DATE NOT NULL,
  "assignedToMemberId" TEXT,
  "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
  "doneByCustomerId" TEXT,
  "doneAt" TIMESTAMP(3),
  "createdByCustomerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FarmTask_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Animal" ADD COLUMN "shedId" TEXT;

CREATE INDEX "FarmShed_farmId_isActive_idx" ON "FarmShed"("farmId", "isActive");
CREATE UNIQUE INDEX "FarmMember_farmId_phone_key" ON "FarmMember"("farmId", "phone");
CREATE INDEX "FarmMember_customerId_status_idx" ON "FarmMember"("customerId", "status");
CREATE INDEX "FarmMember_phone_idx" ON "FarmMember"("phone");
CREATE INDEX "FarmTask_farmId_status_dueOn_idx" ON "FarmTask"("farmId", "status", "dueOn");
CREATE INDEX "FarmTask_assignedToMemberId_status_idx" ON "FarmTask"("assignedToMemberId", "status");

ALTER TABLE "FarmProfile" ADD CONSTRAINT "FarmProfile_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FarmShed" ADD CONSTRAINT "FarmShed_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FarmMember" ADD CONSTRAINT "FarmMember_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FarmTask" ADD CONSTRAINT "FarmTask_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_shedId_fkey" FOREIGN KEY ("shedId") REFERENCES "FarmShed"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Animal_shedId_idx" ON "Animal"("shedId");
