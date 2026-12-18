ALTER TABLE "TelemedConsultation"
  ADD COLUMN "intakeSpeciesCode" TEXT,
  ADD COLUMN "intakeOfferingId" TEXT;

CREATE TABLE "WalletTopUp" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "merchantTransactionId" TEXT NOT NULL,
  "amountPoisha" BIGINT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "gatewayTransactionId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WalletTopUp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WalletTopUp_merchantTransactionId_key" ON "WalletTopUp"("merchantTransactionId");
CREATE INDEX "WalletTopUp_status_createdAt_idx" ON "WalletTopUp"("status", "createdAt");
CREATE INDEX "WalletTopUp_userId_createdAt_idx" ON "WalletTopUp"("userId", "createdAt");
