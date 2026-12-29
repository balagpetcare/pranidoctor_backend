-- Free Zone live (direct free treatment): doctor access, sessions, queue entries, admin credit grants.

-- CreateTable
CREATE TABLE "FreeZoneDoctorAccess" (
    "userId" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL DEFAULT true,
    "grantedByUserId" TEXT,
    "note" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FreeZoneDoctorAccess_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "FreeZoneLiveSession" (
    "id" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "closeReason" VARCHAR(16),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "FreeZoneLiveSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeZoneLiveEntry" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'WAITING',
    "creditSource" VARCHAR(8) NOT NULL,
    "creditState" VARCHAR(12) NOT NULL DEFAULT 'RESERVED',
    "animalId" TEXT,
    "intakeText" VARCHAR(1500),
    "intakePhotoIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "onCall" BOOLEAN NOT NULL DEFAULT false,
    "consultationId" TEXT,
    "doctorNotes" VARCHAR(2000),
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "connectedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "pendingSince" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "reminderSentAt" TIMESTAMP(3),

    CONSTRAINT "FreeZoneLiveEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeZoneCreditGrant" (
    "id" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "monthKey" VARCHAR(7) NOT NULL,
    "amount" INTEGER NOT NULL,
    "note" VARCHAR(300),
    "grantedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FreeZoneCreditGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FreeZoneLiveSession_doctorUserId_status_idx" ON "FreeZoneLiveSession"("doctorUserId", "status");

-- CreateIndex
CREATE INDEX "FreeZoneLiveSession_status_endsAt_idx" ON "FreeZoneLiveSession"("status", "endsAt");

-- CreateIndex
CREATE UNIQUE INDEX "FreeZoneLiveEntry_consultationId_key" ON "FreeZoneLiveEntry"("consultationId");

-- CreateIndex
CREATE INDEX "FreeZoneLiveEntry_sessionId_status_joinedAt_idx" ON "FreeZoneLiveEntry"("sessionId", "status", "joinedAt");

-- CreateIndex
CREATE INDEX "FreeZoneLiveEntry_customerUserId_status_idx" ON "FreeZoneLiveEntry"("customerUserId", "status");

-- CreateIndex
CREATE INDEX "FreeZoneLiveEntry_doctorUserId_status_idx" ON "FreeZoneLiveEntry"("doctorUserId", "status");

-- CreateIndex
CREATE INDEX "FreeZoneLiveEntry_status_expiresAt_idx" ON "FreeZoneLiveEntry"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "FreeZoneCreditGrant_customerUserId_monthKey_idx" ON "FreeZoneCreditGrant"("customerUserId", "monthKey");

-- AddForeignKey
ALTER TABLE "FreeZoneLiveEntry" ADD CONSTRAINT "FreeZoneLiveEntry_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "FreeZoneLiveSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
