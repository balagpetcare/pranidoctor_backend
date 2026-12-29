-- CreateEnum
CREATE TYPE "PartnerInvoiceType" AS ENUM ('PACKAGE', 'MONTHLY');

-- CreateEnum
CREATE TYPE "PartnerInvoiceStatus" AS ENUM ('DUE', 'SUBMITTED', 'PAID', 'WAIVED', 'CANCELLED');

-- CreateTable
CREATE TABLE "PartnerPackage" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "kind" "ProviderKind" NOT NULL DEFAULT 'DOCTOR',
    "nameBn" VARCHAR(80) NOT NULL,
    "nameEn" VARCHAR(80) NOT NULL,
    "descriptionBn" VARCHAR(400),
    "descriptionEn" VARCHAR(400),
    "priceBdt" DECIMAL(12,2) NOT NULL,
    "durationMonths" INTEGER NOT NULL DEFAULT 1,
    "contactsMin" INTEGER,
    "contactsMax" INTEGER,
    "maxDistricts" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerPackage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerSubscription" (
    "id" TEXT NOT NULL,
    "kind" "ProviderKind" NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "packageId" TEXT,
    "visibleUntil" TIMESTAMP(3),
    "freeUntil" TIMESTAMP(3),
    "customFeeBdt" DECIMAL(12,2),
    "adminNote" VARCHAR(400),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerInvoice" (
    "id" TEXT NOT NULL,
    "invoiceNo" VARCHAR(32) NOT NULL,
    "type" "PartnerInvoiceType" NOT NULL,
    "status" "PartnerInvoiceStatus" NOT NULL DEFAULT 'DUE',
    "kind" "ProviderKind" NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "packageId" TEXT,
    "periodKey" VARCHAR(7),
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "amountBdt" DECIMAL(12,2) NOT NULL,
    "breakdownJson" JSONB,
    "dueAt" TIMESTAMP(3),
    "method" VARCHAR(16),
    "trxRef" VARCHAR(64),
    "payerNumber" VARCHAR(20),
    "submittedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "reviewNote" VARCHAR(400),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerInvoicePayment" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "provider" VARCHAR(16) NOT NULL,
    "merchantTransactionId" VARCHAR(40) NOT NULL,
    "gatewayTransactionId" TEXT,
    "amountBdt" DECIMAL(12,2) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'INITIATED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "capturedAt" TIMESTAMP(3),

    CONSTRAINT "PartnerInvoicePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerTrafficDay" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "kind" "ProviderKind" NOT NULL,
    "providerId" TEXT NOT NULL,
    "visitorUserId" TEXT NOT NULL,
    "districtBn" VARCHAR(120),
    "upazilaBn" VARCHAR(120),
    "seen" INTEGER NOT NULL DEFAULT 0,
    "opened" INTEGER NOT NULL DEFAULT 0,
    "contacted" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerTrafficDay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartnerPackage_code_key" ON "PartnerPackage"("code");

-- CreateIndex
CREATE INDEX "PartnerPackage_kind_isActive_sortOrder_idx" ON "PartnerPackage"("kind", "isActive", "sortOrder");

-- CreateIndex
CREATE INDEX "PartnerSubscription_userId_idx" ON "PartnerSubscription"("userId");

-- CreateIndex
CREATE INDEX "PartnerSubscription_kind_visibleUntil_idx" ON "PartnerSubscription"("kind", "visibleUntil");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerSubscription_kind_providerId_key" ON "PartnerSubscription"("kind", "providerId");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerInvoice_invoiceNo_key" ON "PartnerInvoice"("invoiceNo");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerInvoice_trxRef_key" ON "PartnerInvoice"("trxRef");

-- CreateIndex
CREATE INDEX "PartnerInvoice_userId_createdAt_idx" ON "PartnerInvoice"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PartnerInvoice_status_dueAt_idx" ON "PartnerInvoice"("status", "dueAt");

-- CreateIndex
CREATE INDEX "PartnerInvoice_kind_providerId_status_idx" ON "PartnerInvoice"("kind", "providerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerInvoice_kind_providerId_type_periodKey_key" ON "PartnerInvoice"("kind", "providerId", "type", "periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerInvoicePayment_merchantTransactionId_key" ON "PartnerInvoicePayment"("merchantTransactionId");

-- CreateIndex
CREATE INDEX "PartnerInvoicePayment_invoiceId_idx" ON "PartnerInvoicePayment"("invoiceId");

-- CreateIndex
CREATE INDEX "PartnerInvoicePayment_status_createdAt_idx" ON "PartnerInvoicePayment"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PartnerTrafficDay_day_idx" ON "PartnerTrafficDay"("day");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerTrafficDay_kind_providerId_day_visitorUserId_key" ON "PartnerTrafficDay"("kind", "providerId", "day", "visitorUserId");

-- AddForeignKey
ALTER TABLE "PartnerSubscription" ADD CONSTRAINT "PartnerSubscription_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "PartnerPackage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerInvoice" ADD CONSTRAINT "PartnerInvoice_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "PartnerPackage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerInvoicePayment" ADD CONSTRAINT "PartnerInvoicePayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "PartnerInvoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Launch packages for doctors. Prices and limits stay editable from the admin panel.
INSERT INTO "PartnerPackage" ("id", "code", "kind", "nameBn", "nameEn", "descriptionBn", "descriptionEn", "priceBdt", "durationMonths", "contactsMin", "contactsMax", "maxDistricts", "sortOrder", "updatedAt")
VALUES
  ('pkg_doctor_basic', 'DOCTOR_BASIC', 'DOCTOR', 'সাধারণ প্যাকেজ', 'Basic package', 'নিজের কাজের এলাকায় ডাক্তার তালিকায় দেখানো হবে।', 'Listed in the doctor directory for your working area.', 1500, 1, 10, 15, 2, 1, CURRENT_TIMESTAMP),
  ('pkg_doctor_plus', 'DOCTOR_PLUS', 'DOCTOR', 'প্লাস প্যাকেজ', 'Plus package', 'বেশি জেলায় ডাক্তার তালিকায় দেখানো হবে।', 'Listed in the doctor directory across more districts.', 2500, 1, 20, 30, 5, 2, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
