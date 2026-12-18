CREATE TABLE "TelemedDirectThread" (
  "id" TEXT NOT NULL,
  "pairKey" TEXT NOT NULL,
  "requesterUserId" TEXT NOT NULL,
  "recipientUserId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TelemedDirectThread_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TelemedDirectThread_status_check" CHECK ("status" IN ('PENDING', 'ACCEPTED', 'REJECTED'))
);
CREATE UNIQUE INDEX "TelemedDirectThread_pairKey_key" ON "TelemedDirectThread"("pairKey");
CREATE INDEX "TelemedDirectThread_requesterUserId_createdAt_idx" ON "TelemedDirectThread"("requesterUserId", "createdAt");
CREATE INDEX "TelemedDirectThread_recipientUserId_createdAt_idx" ON "TelemedDirectThread"("recipientUserId", "createdAt");
