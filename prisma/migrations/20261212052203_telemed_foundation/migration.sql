-- CreateEnum
CREATE TYPE "TelemedConsultationMode" AS ENUM ('INSTANT', 'SCHEDULED');

-- CreateEnum
CREATE TYPE "TelemedConsultationStatus" AS ENUM ('PENDING_PAYMENT', 'PAYMENT_FAILED', 'AWAITING_DOCTOR', 'DOCTOR_DECLINED', 'EXPIRED', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED_BY_PATIENT', 'CANCELLED_BY_DOCTOR', 'NO_SHOW_PATIENT', 'NO_SHOW_DOCTOR', 'DISPUTED', 'REFUND_PENDING', 'REFUNDED', 'SETTLEMENT_ELIGIBLE', 'SETTLED');

-- CreateEnum
CREATE TYPE "TelemedPaymentStatus" AS ENUM ('INITIATED', 'CAPTURED', 'FAILED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "TelemedCallStatus" AS ENUM ('RINGING', 'ACCEPTED', 'ACTIVE', 'ENDED', 'REJECTED', 'CANCELLED', 'MISSED', 'FAILED');

-- CreateEnum
CREATE TYPE "TelemedEarningStatus" AS ENUM ('PENDING', 'ELIGIBLE', 'PAID', 'FROZEN');

-- CreateEnum
CREATE TYPE "TelemedPayoutStatus" AS ENUM ('PLANNED', 'EXPORTED', 'PAID');

-- CreateEnum
CREATE TYPE "TelemedPayoutMethod" AS ENUM ('BANK', 'BKASH', 'NAGAD', 'ROCKET');

-- CreateTable
CREATE TABLE "TelemedConsultation" (
    "id" TEXT NOT NULL,
    "mode" "TelemedConsultationMode" NOT NULL,
    "status" "TelemedConsultationStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "patientUserId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "feePoisha" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BDT',
    "responseWindowSeconds" INTEGER NOT NULL DEFAULT 600,
    "respondBy" TIMESTAMP(3),
    "scheduledStart" TIMESTAMP(3),
    "scheduledEnd" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "disputeWindowEndsAt" TIMESTAMP(3),
    "intakeAnimalType" TEXT,
    "intakeProblem" VARCHAR(500),
    "paymentRedirectUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedConsultation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedConsultationEvent" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "fromStatus" "TelemedConsultationStatus",
    "toStatus" "TelemedConsultationStatus" NOT NULL,
    "actorUserId" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedConsultationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedPayment" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'EPS',
    "merchantTransactionId" TEXT NOT NULL,
    "gatewayTransactionId" TEXT,
    "amountPoisha" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BDT',
    "status" "TelemedPaymentStatus" NOT NULL DEFAULT 'INITIATED',
    "idempotencyKey" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedPaymentTransaction" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "externalEventId" TEXT,
    "responseRedacted" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedPaymentTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedLedgerEntry" (
    "id" TEXT NOT NULL,
    "journalId" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "debitPoisha" BIGINT NOT NULL DEFAULT 0,
    "creditPoisha" BIGINT NOT NULL DEFAULT 0,
    "memo" TEXT,
    "paymentId" TEXT,
    "consultationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedDoctorEarning" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "amountPoisha" BIGINT NOT NULL,
    "status" "TelemedEarningStatus" NOT NULL DEFAULT 'PENDING',
    "completedAt" TIMESTAMP(3) NOT NULL,
    "disputeWindowEndsAt" TIMESTAMP(3) NOT NULL,
    "payoutId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedDoctorEarning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedDoctorPayout" (
    "id" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "periodYear" INTEGER NOT NULL,
    "periodMonth" INTEGER NOT NULL,
    "amountPoisha" BIGINT NOT NULL,
    "status" "TelemedPayoutStatus" NOT NULL DEFAULT 'PLANNED',
    "idempotencyKey" TEXT NOT NULL,
    "transferReference" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedDoctorPayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedVideoCall" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" "TelemedCallStatus" NOT NULL DEFAULT 'RINGING',
    "initiatedByUserId" TEXT NOT NULL,
    "ringStartedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activeAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "durationSeconds" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    "patientUserId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "joinedUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "version" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "TelemedVideoCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedVideoCallEvent" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "actorUserId" TEXT,
    "externalEventId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedVideoCallEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedPayoutAccount" (
    "id" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "method" "TelemedPayoutMethod" NOT NULL,
    "accountName" TEXT NOT NULL,
    "bankName" TEXT,
    "branchName" TEXT,
    "routingNumber" TEXT,
    "encryptedAccountNumber" TEXT NOT NULL,
    "maskedAccountNumber" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedPayoutAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TelemedConsultation_doctorUserId_status_idx" ON "TelemedConsultation"("doctorUserId", "status");

-- CreateIndex
CREATE INDEX "TelemedConsultation_patientUserId_status_idx" ON "TelemedConsultation"("patientUserId", "status");

-- CreateIndex
CREATE INDEX "TelemedConsultation_status_respondBy_idx" ON "TelemedConsultation"("status", "respondBy");

-- CreateIndex
CREATE INDEX "TelemedConsultation_scheduledStart_idx" ON "TelemedConsultation"("scheduledStart");

-- CreateIndex
CREATE INDEX "TelemedConsultationEvent_consultationId_createdAt_idx" ON "TelemedConsultationEvent"("consultationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPayment_consultationId_key" ON "TelemedPayment"("consultationId");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPayment_merchantTransactionId_key" ON "TelemedPayment"("merchantTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPayment_idempotencyKey_key" ON "TelemedPayment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TelemedPayment_status_idx" ON "TelemedPayment"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPaymentTransaction_paymentId_kind_externalEventId_key" ON "TelemedPaymentTransaction"("paymentId", "kind", "externalEventId");

-- CreateIndex
CREATE INDEX "TelemedLedgerEntry_journalId_idx" ON "TelemedLedgerEntry"("journalId");

-- CreateIndex
CREATE INDEX "TelemedLedgerEntry_account_createdAt_idx" ON "TelemedLedgerEntry"("account", "createdAt");

-- CreateIndex
CREATE INDEX "TelemedLedgerEntry_paymentId_idx" ON "TelemedLedgerEntry"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedDoctorEarning_consultationId_key" ON "TelemedDoctorEarning"("consultationId");

-- CreateIndex
CREATE INDEX "TelemedDoctorEarning_doctorUserId_status_idx" ON "TelemedDoctorEarning"("doctorUserId", "status");

-- CreateIndex
CREATE INDEX "TelemedDoctorEarning_status_disputeWindowEndsAt_idx" ON "TelemedDoctorEarning"("status", "disputeWindowEndsAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedDoctorPayout_idempotencyKey_key" ON "TelemedDoctorPayout"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TelemedDoctorPayout_status_idx" ON "TelemedDoctorPayout"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedDoctorPayout_doctorUserId_periodYear_periodMonth_key" ON "TelemedDoctorPayout"("doctorUserId", "periodYear", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedVideoCall_roomName_key" ON "TelemedVideoCall"("roomName");

-- CreateIndex
CREATE INDEX "TelemedVideoCall_consultationId_idx" ON "TelemedVideoCall"("consultationId");

-- CreateIndex
CREATE INDEX "TelemedVideoCall_status_idx" ON "TelemedVideoCall"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedVideoCallEvent_externalEventId_key" ON "TelemedVideoCallEvent"("externalEventId");

-- CreateIndex
CREATE INDEX "TelemedVideoCallEvent_callId_occurredAt_idx" ON "TelemedVideoCallEvent"("callId", "occurredAt");

-- CreateIndex
CREATE INDEX "TelemedPayoutAccount_doctorUserId_disabledAt_idx" ON "TelemedPayoutAccount"("doctorUserId", "disabledAt");

-- AddForeignKey
ALTER TABLE "TelemedConsultation" ADD CONSTRAINT "TelemedConsultation_patientUserId_fkey" FOREIGN KEY ("patientUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedConsultation" ADD CONSTRAINT "TelemedConsultation_doctorUserId_fkey" FOREIGN KEY ("doctorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedConsultationEvent" ADD CONSTRAINT "TelemedConsultationEvent_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "TelemedConsultation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedPayment" ADD CONSTRAINT "TelemedPayment_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "TelemedConsultation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedPaymentTransaction" ADD CONSTRAINT "TelemedPaymentTransaction_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "TelemedPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedLedgerEntry" ADD CONSTRAINT "TelemedLedgerEntry_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "TelemedPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedDoctorEarning" ADD CONSTRAINT "TelemedDoctorEarning_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "TelemedConsultation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedDoctorEarning" ADD CONSTRAINT "TelemedDoctorEarning_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "TelemedDoctorPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedDoctorEarning" ADD CONSTRAINT "TelemedDoctorEarning_doctorUserId_fkey" FOREIGN KEY ("doctorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedDoctorPayout" ADD CONSTRAINT "TelemedDoctorPayout_doctorUserId_fkey" FOREIGN KEY ("doctorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey

-- AddForeignKey
ALTER TABLE "TelemedVideoCallEvent" ADD CONSTRAINT "TelemedVideoCallEvent_callId_fkey" FOREIGN KEY ("callId") REFERENCES "TelemedVideoCall"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedPayoutAccount" ADD CONSTRAINT "TelemedPayoutAccount_doctorUserId_fkey" FOREIGN KEY ("doctorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Call service (consultationId = service request id, no FK) and consultation chat
CREATE TABLE "TelemedWebhookSeen" (
    "eventId" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelemedWebhookSeen_pkey" PRIMARY KEY ("eventId")
);

CREATE TABLE "TelemedConversation" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "patientUserId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TelemedConversation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TelemedConversation_serviceRequestId_key" ON "TelemedConversation"("serviceRequestId");

CREATE TABLE "TelemedConversationRead" (
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "upToSeq" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TelemedConversationRead_pkey" PRIMARY KEY ("conversationId","userId")
);

CREATE TABLE "TelemedAttachment" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "uploaderUserId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelemedAttachment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TelemedMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "senderUserId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "text" TEXT,
    "attachmentId" TEXT,
    "clientMsgId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelemedMessage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TelemedMessage_attachmentId_key" ON "TelemedMessage"("attachmentId");
CREATE UNIQUE INDEX "TelemedMessage_conversationId_seq_key" ON "TelemedMessage"("conversationId", "seq");
CREATE UNIQUE INDEX "TelemedMessage_senderUserId_clientMsgId_key" ON "TelemedMessage"("senderUserId", "clientMsgId");

ALTER TABLE "TelemedConversationRead" ADD CONSTRAINT "TelemedConversationRead_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "TelemedConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TelemedAttachment" ADD CONSTRAINT "TelemedAttachment_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "TelemedConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TelemedMessage" ADD CONSTRAINT "TelemedMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "TelemedConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TelemedMessage" ADD CONSTRAINT "TelemedMessage_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "TelemedAttachment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
