-- Service flow: presence timers, booking modes, wallet, payments, proofs, disputes, location trail.
-- Additive only (new nullable/default columns and new tables).

ALTER TABLE "ProviderPresence"
  ADD COLUMN IF NOT EXISTS "offlineUntil" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "emergencyEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "activeEmergencyRequestId" TEXT,
  ADD COLUMN IF NOT EXISTS "lat" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "lng" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "locationUpdatedAt" TIMESTAMP(3);

ALTER TABLE "ProviderServiceOffering"
  ADD COLUMN IF NOT EXISTS "bookingModes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "ServiceRequest"
  ADD COLUMN IF NOT EXISTS "deliveryMode" TEXT,
  ADD COLUMN IF NOT EXISTS "parentRequestId" TEXT,
  ADD COLUMN IF NOT EXISTS "species" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentMode" TEXT,
  ADD COLUMN IF NOT EXISTS "totalFeeBdt" DECIMAL(12,2),
  ADD COLUMN IF NOT EXISTS "prepaidBdt" DECIMAL(12,2),
  ADD COLUMN IF NOT EXISTS "confirmDeadlineAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "serviceLat" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "serviceLng" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "completionOtpHash" TEXT,
  ADD COLUMN IF NOT EXISTS "completionOtpExpiresAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "completionOtpAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "completionMethod" TEXT,
  ADD COLUMN IF NOT EXISTS "customerWaivedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "providerClaimedDoneAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "settledAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "ServiceRequest_deliveryMode_status_idx" ON "ServiceRequest"("deliveryMode", "status");
CREATE INDEX IF NOT EXISTS "ServiceRequest_confirmDeadlineAt_idx" ON "ServiceRequest"("confirmDeadlineAt");
CREATE INDEX IF NOT EXISTS "ServiceRequest_parentRequestId_idx" ON "ServiceRequest"("parentRequestId");

CREATE TABLE "WalletAccount" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "balanceBdt" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WalletAccount_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WalletAccount_balance_nonneg" CHECK ("balanceBdt" >= 0)
);
CREATE UNIQUE INDEX "WalletAccount_userId_key" ON "WalletAccount"("userId");

CREATE TABLE "WalletTransaction" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "amountBdt" DECIMAL(14,2) NOT NULL,
  "balanceAfterBdt" DECIMAL(14,2) NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "serviceRequestId" TEXT,
  "paymentId" TEXT,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WalletTransaction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WalletTransaction_idempotencyKey_key" ON "WalletTransaction"("idempotencyKey");
CREATE INDEX "WalletTransaction_accountId_createdAt_idx" ON "WalletTransaction"("accountId", "createdAt");
CREATE INDEX "WalletTransaction_serviceRequestId_idx" ON "WalletTransaction"("serviceRequestId");
ALTER TABLE "WalletTransaction" ADD CONSTRAINT "WalletTransaction_accountId_fkey"
  FOREIGN KEY ("accountId") REFERENCES "WalletAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ServicePayment" (
  "id" TEXT NOT NULL,
  "serviceRequestId" TEXT NOT NULL,
  "customerUserId" TEXT NOT NULL,
  "amountBdt" DECIMAL(12,2) NOT NULL,
  "method" TEXT NOT NULL,
  "provider" TEXT,
  "externalId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "processingPct" DECIMAL(5,2) NOT NULL,
  "platformPct" DECIMAL(5,2) NOT NULL,
  "processingFeeBdt" DECIMAL(12,2) NOT NULL,
  "platformFeeBdt" DECIMAL(12,2) NOT NULL,
  "providerNetBdt" DECIMAL(12,2) NOT NULL,
  "refundedBdt" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "idempotencyKey" TEXT NOT NULL,
  "capturedAt" TIMESTAMP(3),
  "settledAt" TIMESTAMP(3),
  "refundedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ServicePayment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ServicePayment_idempotencyKey_key" ON "ServicePayment"("idempotencyKey");
CREATE INDEX "ServicePayment_serviceRequestId_idx" ON "ServicePayment"("serviceRequestId");
CREATE INDEX "ServicePayment_customerUserId_idx" ON "ServicePayment"("customerUserId");
CREATE INDEX "ServicePayment_status_idx" ON "ServicePayment"("status");
CREATE INDEX "ServicePayment_externalId_idx" ON "ServicePayment"("externalId");
ALTER TABLE "ServicePayment" ADD CONSTRAINT "ServicePayment_serviceRequestId_fkey"
  FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ServiceVisitProof" (
  "id" TEXT NOT NULL,
  "serviceRequestId" TEXT NOT NULL,
  "providerUserId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "mediaUrl" TEXT NOT NULL,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "takenAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceVisitProof_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ServiceVisitProof_serviceRequestId_idx" ON "ServiceVisitProof"("serviceRequestId");
ALTER TABLE "ServiceVisitProof" ADD CONSTRAINT "ServiceVisitProof_serviceRequestId_fkey"
  FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ServiceDispute" (
  "id" TEXT NOT NULL,
  "serviceRequestId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "providerClaim" TEXT,
  "customerClaim" TEXT,
  "decision" TEXT,
  "decisionNote" TEXT,
  "decidedByAdminId" TEXT,
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ServiceDispute_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ServiceDispute_status_createdAt_idx" ON "ServiceDispute"("status", "createdAt");
CREATE INDEX "ServiceDispute_serviceRequestId_idx" ON "ServiceDispute"("serviceRequestId");
ALTER TABLE "ServiceDispute" ADD CONSTRAINT "ServiceDispute_serviceRequestId_fkey"
  FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ProviderLocationPoint" (
  "id" TEXT NOT NULL,
  "kind" "ProviderKind" NOT NULL,
  "providerId" TEXT NOT NULL,
  "serviceRequestId" TEXT,
  "lat" DOUBLE PRECISION NOT NULL,
  "lng" DOUBLE PRECISION NOT NULL,
  "accuracyM" DOUBLE PRECISION,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProviderLocationPoint_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ProviderLocationPoint_serviceRequestId_recordedAt_idx" ON "ProviderLocationPoint"("serviceRequestId", "recordedAt");
CREATE INDEX "ProviderLocationPoint_recordedAt_idx" ON "ProviderLocationPoint"("recordedAt");
