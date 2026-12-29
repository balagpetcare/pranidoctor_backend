-- CreateTable
CREATE TABLE "ShopDepartment" (
    "key" VARCHAR(48) NOT NULL,
    "nameBn" VARCHAR(80) NOT NULL,
    "nameEn" VARCHAR(80) NOT NULL,
    "drawing" VARCHAR(80) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "ShopDepartment_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ShopSubDepartment" (
    "key" VARCHAR(64) NOT NULL,
    "departmentKey" VARCHAR(48) NOT NULL,
    "nameBn" VARCHAR(80) NOT NULL,
    "nameEn" VARCHAR(80) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "ShopSubDepartment_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ShopCategoryMap" (
    "categoryId" VARCHAR(64) NOT NULL,
    "categoryCode" VARCHAR(64) NOT NULL,
    "departmentKey" VARCHAR(48) NOT NULL,
    "subDepartmentKey" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "ShopCategoryMap_pkey" PRIMARY KEY ("categoryId")
);

-- CreateTable
CREATE TABLE "ShopVariantStock" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "variantId" VARCHAR(40) NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    "note" VARCHAR(300),
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "ShopVariantStock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopOrder" (
    "id" TEXT NOT NULL,
    "orderNo" VARCHAR(32) NOT NULL,
    "userId" TEXT NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PLACED',
    "paymentMethod" VARCHAR(12) NOT NULL,
    "paymentStatus" VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    "idempotencyKey" VARCHAR(120) NOT NULL,
    "subtotalBdt" DECIMAL(12,2) NOT NULL,
    "discountBdt" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "deliveryBdt" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalBdt" DECIMAL(12,2) NOT NULL,
    "couponCode" VARCHAR(40),
    "couponId" TEXT,
    "address" JSONB NOT NULL,
    "contactName" VARCHAR(120) NOT NULL,
    "contactPhone" VARCHAR(32) NOT NULL,
    "landmark" VARCHAR(200),
    "note" VARCHAR(500),
    "staffNote" VARCHAR(500),
    "placedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "packingAt" TIMESTAMP(3),
    "onTheWayAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" VARCHAR(300),
    "refundedAt" TIMESTAMP(3),
    "walletTxnId" VARCHAR(80),

CONSTRAINT "ShopOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopOrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "variantId" VARCHAR(40) NOT NULL,
    "catalogId" VARCHAR(40) NOT NULL,
    "nameBn" VARCHAR(300) NOT NULL,
    "variantName" VARCHAR(300) NOT NULL,
    "unitPriceBdt" DECIMAL(12,2) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "lineTotalBdt" DECIMAL(12,2) NOT NULL,
    "photoUrl" VARCHAR(1000),
    "prescriptionId" TEXT,

CONSTRAINT "ShopOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopOrderEvent" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "note" VARCHAR(300),
    "actorKind" VARCHAR(12) NOT NULL DEFAULT 'SYSTEM',
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ShopOrderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopOrderPayment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "provider" VARCHAR(24) NOT NULL DEFAULT 'EPS',
    "merchantTransactionId" VARCHAR(64) NOT NULL,
    "gatewayTransactionId" VARCHAR(120),
    "amountBdt" DECIMAL(12,2) NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'INITIATED',
    "idempotencyKey" VARCHAR(120) NOT NULL,
    "capturedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "ShopOrderPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopAddress" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "label" VARCHAR(60),
    "recipientName" VARCHAR(120) NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "divisionId" TEXT,
    "districtId" TEXT,
    "upazilaId" TEXT,
    "unionId" TEXT,
    "areaText" VARCHAR(200) NOT NULL,
    "addressLine" VARCHAR(300) NOT NULL,
    "landmark" VARCHAR(200),
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "ShopAddress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopWishlistItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "variantId" VARCHAR(40) NOT NULL,
    "catalogId" VARCHAR(40) NOT NULL,
    "savedPriceBdt" DECIMAL(12,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ShopWishlistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopStockAlert" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "variantId" VARCHAR(40) NOT NULL,
    "catalogId" VARCHAR(40) NOT NULL,
    "notifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ShopStockAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopCoupon" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "titleBn" VARCHAR(120) NOT NULL,
    "titleEn" VARCHAR(120) NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "value" DECIMAL(12,2) NOT NULL,
    "minSubtotalBdt" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "maxDiscountBdt" DECIMAL(12,2),
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "totalLimit" INTEGER,
    "perCustomerLimit" INTEGER NOT NULL DEFAULT 1,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

CONSTRAINT "ShopCoupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopCouponRedemption" (
    "id" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "amountBdt" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ShopCouponRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopReview" (
    "id" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "catalogId" VARCHAR(40) NOT NULL,
    "rating" INTEGER NOT NULL,
    "body" TEXT,
    "photoUrls" TEXT[],
    "isHidden" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ShopReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopQuestion" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "catalogId" VARCHAR(40) NOT NULL,
    "userId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT,
    "answeredByUserId" TEXT,
    "answeredAt" TIMESTAMP(3),
    "isHidden" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ShopQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopReturn" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" VARCHAR(40) NOT NULL,
    "note" TEXT,
    "photoUrl" VARCHAR(1000),
    "status" VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    "refundBdt" DECIMAL(12,2),
    "decisionNote" VARCHAR(300),
    "decidedAt" TIMESTAMP(3),
    "decidedByUserId" TEXT,
    "walletTxnId" VARCHAR(80),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ShopReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopPriceReport" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "variantId" VARCHAR(40) NOT NULL,
    "sourceId" VARCHAR(40),
    "userId" TEXT,
    "note" VARCHAR(300),
    "status" VARCHAR(12) NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ShopPriceReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopSearchTerm" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "term" VARCHAR(120) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "ShopSearchTerm_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ShopDepartment_sortOrder_idx" ON "ShopDepartment"("sortOrder");

-- CreateIndex
CREATE INDEX "ShopSubDepartment_departmentKey_sortOrder_idx" ON "ShopSubDepartment"("departmentKey", "sortOrder");

-- CreateIndex
CREATE INDEX "ShopCategoryMap_departmentKey_idx" ON "ShopCategoryMap"("departmentKey");

-- CreateIndex
CREATE INDEX "ShopVariantStock_kind_state_idx" ON "ShopVariantStock"("kind", "state");

-- CreateIndex
CREATE UNIQUE INDEX "ShopVariantStock_kind_variantId_key" ON "ShopVariantStock"("kind", "variantId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopOrder_orderNo_key" ON "ShopOrder"("orderNo");

-- CreateIndex
CREATE UNIQUE INDEX "ShopOrder_idempotencyKey_key" ON "ShopOrder"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ShopOrder_userId_placedAt_idx" ON "ShopOrder"("userId", "placedAt");

-- CreateIndex
CREATE INDEX "ShopOrder_status_placedAt_idx" ON "ShopOrder"("status", "placedAt");

-- CreateIndex
CREATE INDEX "ShopOrderItem_orderId_idx" ON "ShopOrderItem"("orderId");

-- CreateIndex
CREATE INDEX "ShopOrderItem_variantId_idx" ON "ShopOrderItem"("variantId");

-- CreateIndex
CREATE INDEX "ShopOrderEvent_orderId_createdAt_idx" ON "ShopOrderEvent"("orderId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShopOrderPayment_merchantTransactionId_key" ON "ShopOrderPayment"("merchantTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopOrderPayment_idempotencyKey_key" ON "ShopOrderPayment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ShopOrderPayment_orderId_idx" ON "ShopOrderPayment"("orderId");

-- CreateIndex
CREATE INDEX "ShopOrderPayment_status_idx" ON "ShopOrderPayment"("status");

-- CreateIndex
CREATE INDEX "ShopAddress_userId_deletedAt_idx" ON "ShopAddress"("userId", "deletedAt");

-- CreateIndex
CREATE INDEX "ShopWishlistItem_userId_createdAt_idx" ON "ShopWishlistItem"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShopWishlistItem_userId_kind_variantId_key" ON "ShopWishlistItem"("userId", "kind", "variantId");

-- CreateIndex
CREATE INDEX "ShopStockAlert_kind_variantId_notifiedAt_idx" ON "ShopStockAlert"("kind", "variantId", "notifiedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShopStockAlert_userId_kind_variantId_key" ON "ShopStockAlert"("userId", "kind", "variantId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopCoupon_code_key" ON "ShopCoupon"("code");

-- CreateIndex
CREATE INDEX "ShopCoupon_isActive_endsAt_idx" ON "ShopCoupon"("isActive", "endsAt");

-- CreateIndex
CREATE INDEX "ShopCouponRedemption_couponId_userId_idx" ON "ShopCouponRedemption"("couponId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopCouponRedemption_couponId_orderId_key" ON "ShopCouponRedemption"("couponId", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "ShopReview_orderItemId_key" ON "ShopReview"("orderItemId");

-- CreateIndex
CREATE INDEX "ShopReview_kind_catalogId_createdAt_idx" ON "ShopReview"("kind", "catalogId", "createdAt");

-- CreateIndex
CREATE INDEX "ShopReview_userId_idx" ON "ShopReview"("userId");

-- CreateIndex
CREATE INDEX "ShopQuestion_kind_catalogId_answeredAt_idx" ON "ShopQuestion"("kind", "catalogId", "answeredAt");

-- CreateIndex
CREATE INDEX "ShopReturn_orderId_idx" ON "ShopReturn"("orderId");

-- CreateIndex
CREATE INDEX "ShopReturn_status_createdAt_idx" ON "ShopReturn"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ShopReturn_userId_createdAt_idx" ON "ShopReturn"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ShopPriceReport_status_createdAt_idx" ON "ShopPriceReport"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ShopPriceReport_variantId_idx" ON "ShopPriceReport"("variantId");

-- CreateIndex
CREATE INDEX "ShopSearchTerm_userId_createdAt_idx" ON "ShopSearchTerm"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShopSearchTerm_userId_term_key" ON "ShopSearchTerm"("userId", "term");

-- AddForeignKey
ALTER TABLE "ShopSubDepartment" ADD CONSTRAINT "ShopSubDepartment_departmentKey_fkey" FOREIGN KEY ("departmentKey") REFERENCES "ShopDepartment"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopOrderItem" ADD CONSTRAINT "ShopOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ShopOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopOrderEvent" ADD CONSTRAINT "ShopOrderEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ShopOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopOrderPayment" ADD CONSTRAINT "ShopOrderPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ShopOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopReview" ADD CONSTRAINT "ShopReview_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "ShopOrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopReturn" ADD CONSTRAINT "ShopReturn_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ShopOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
