◇ injected env (0) from .env // tip: ⌘ custom filepath { path: '/custom/path/.env' }
-- CreateTable
CREATE TABLE "CommissionRule" (
    "id" TEXT NOT NULL,
    "providerKind" "ProviderKind",
    "providerId" TEXT,
    "offeringId" TEXT,
    "deliveryMode" VARCHAR(32),
    "speciesGroup" VARCHAR(12),
    "platformPct" DECIMAL(5,2),
    "platformFlatBdt" DECIMAL(12,2),
    "processingPct" DECIMAL(5,2) NOT NULL DEFAULT 5,
    "minFeeBdt" DECIMAL(12,2),
    "validFrom" TIMESTAMP(3) NOT NULL,
    "validTo" TIMESTAMP(3),
    "note" VARCHAR(200),
    "createdByAdminId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommissionRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerPayoutAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "method" VARCHAR(8) NOT NULL,
    "holderName" VARCHAR(120) NOT NULL,
    "numberEnc" TEXT NOT NULL,
    "last4" VARCHAR(4) NOT NULL,
    "numberHash" VARCHAR(64) NOT NULL,
    "bankName" VARCHAR(80),
    "branchName" VARCHAR(80),
    "routingNo" VARCHAR(9),
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "reviewNote" VARCHAR(400),
    "reviewedByAdminId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "usableFrom" TIMESTAMP(3),
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerPayoutAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerPayoutPref" (
    "userId" TEXT NOT NULL,
    "autoEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerPayoutPref_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PayoutSetting" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "autoEnabled" BOOLEAN NOT NULL DEFAULT true,
    "minPayoutBdt" DECIMAL(12,2) NOT NULL DEFAULT 500,
    "waitHours" INTEGER NOT NULL DEFAULT 72,
    "accountWaitHours" INTEGER NOT NULL DEFAULT 72,
    "hourOfDay" INTEGER NOT NULL DEFAULT 10,
    "emergencyStop" BOOLEAN NOT NULL DEFAULT false,
    "updatedByAdminId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayoutSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayoutBatch" (
    "id" TEXT NOT NULL,
    "periodKey" VARCHAR(7) NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
    "totalBdt" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "partnerCount" INTEGER NOT NULL DEFAULT 0,
    "createdByAdminId" TEXT,
    "approvedByAdminId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "exportedByAdminId" TEXT,
    "exportedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayoutBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerPayout" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT,
    "method" VARCHAR(8),
    "amountBdt" DECIMAL(12,2) NOT NULL,
    "grossBdt" DECIMAL(12,2) NOT NULL,
    "feesBdt" DECIMAL(12,2) NOT NULL,
    "serviceCount" INTEGER NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "holdReason" VARCHAR(200),
    "reference" VARCHAR(24) NOT NULL,
    "bankRef" VARCHAR(64),
    "failureReason" VARCHAR(200),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerPayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerPayoutItem" (
    "id" TEXT NOT NULL,
    "payoutId" TEXT NOT NULL,
    "servicePaymentId" TEXT NOT NULL,
    "amountBdt" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "PartnerPayoutItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayoutHold" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "servicePaymentId" TEXT,
    "reason" VARCHAR(200) NOT NULL,
    "createdByAdminId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "releasedByAdminId" TEXT,

    CONSTRAINT "PayoutHold_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommissionRule_validFrom_validTo_idx" ON "CommissionRule"("validFrom", "validTo");

-- CreateIndex
CREATE INDEX "CommissionRule_providerKind_providerId_idx" ON "CommissionRule"("providerKind", "providerId");

-- CreateIndex
CREATE INDEX "PartnerPayoutAccount_userId_status_idx" ON "PartnerPayoutAccount"("userId", "status");

-- CreateIndex
CREATE INDEX "PartnerPayoutAccount_numberHash_idx" ON "PartnerPayoutAccount"("numberHash");

-- CreateIndex
CREATE INDEX "PartnerPayoutAccount_status_createdAt_idx" ON "PartnerPayoutAccount"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PayoutBatch_periodKey_key" ON "PayoutBatch"("periodKey");

-- CreateIndex
CREATE INDEX "PayoutBatch_status_scheduledFor_idx" ON "PayoutBatch"("status", "scheduledFor");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerPayout_reference_key" ON "PartnerPayout"("reference");

-- CreateIndex
CREATE INDEX "PartnerPayout_userId_createdAt_idx" ON "PartnerPayout"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PartnerPayout_status_idx" ON "PartnerPayout"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerPayout_batchId_userId_key" ON "PartnerPayout"("batchId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerPayoutItem_servicePaymentId_key" ON "PartnerPayoutItem"("servicePaymentId");

-- CreateIndex
CREATE INDEX "PartnerPayoutItem_payoutId_idx" ON "PartnerPayoutItem"("payoutId");

-- CreateIndex
CREATE INDEX "PayoutHold_userId_releasedAt_idx" ON "PayoutHold"("userId", "releasedAt");

-- CreateIndex
CREATE INDEX "PayoutHold_servicePaymentId_releasedAt_idx" ON "PayoutHold"("servicePaymentId", "releasedAt");

-- AddForeignKey
ALTER TABLE "PartnerPayout" ADD CONSTRAINT "PartnerPayout_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PayoutBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerPayout" ADD CONSTRAINT "PartnerPayout_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "PartnerPayoutAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerPayoutItem" ADD CONSTRAINT "PartnerPayoutItem_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "PartnerPayout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

