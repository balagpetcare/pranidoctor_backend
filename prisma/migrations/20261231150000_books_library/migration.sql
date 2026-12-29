-- বইঘর (book library): books, files, contents, page text, issues, rights, orders, entitlements, sync, reviews, change log.
-- Additive only: new enums and new tables, no change to an existing table.

CREATE TYPE "BookStatus" AS ENUM ('DRAFT', 'READY', 'PUBLISHED', 'HIDDEN', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "BookAccess" AS ENUM ('FREE', 'PAID');

-- CreateEnum
CREATE TYPE "BookFileStatus" AS ENUM ('UPLOADING', 'UPLOADED', 'PREPARING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "BookTextStatus" AS ENUM ('NONE', 'DRAFT', 'APPROVED');

-- CreateEnum
CREATE TYPE "BookIssueSeverity" AS ENUM ('BLOCKER', 'WARNING');

-- CreateEnum
CREATE TYPE "BookSubjectKind" AS ENUM ('ANIMAL', 'TOPIC');

-- CreateEnum
CREATE TYPE "BookPageTextSource" AS ENUM ('UNICODE', 'BIJOY', 'NONE');

-- CreateEnum
CREATE TYPE "BookRightsOwnerType" AS ENUM ('OWN_WORK', 'AUTHOR', 'PUBLISHER', 'PUBLIC_DOMAIN');

-- CreateEnum
CREATE TYPE "BookRightsStatus" AS ENUM ('DRAFT', 'ACTIVE', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "BookEntitlementSource" AS ENUM ('FREE', 'PURCHASE', 'GIFT');

-- CreateEnum
CREATE TYPE "BookOrderStatus" AS ENUM ('PLACED', 'PAID', 'FAILED', 'CANCELLED', 'REFUNDED');

CREATE TABLE "books" (
    "id" TEXT NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "titleBn" VARCHAR(240) NOT NULL,
    "titleEn" VARCHAR(240),
    "subtitle" VARCHAR(400),
    "description" TEXT,
    "language" VARCHAR(8) NOT NULL DEFAULT 'bn',
    "status" "BookStatus" NOT NULL DEFAULT 'DRAFT',
    "access" "BookAccess" NOT NULL DEFAULT 'FREE',
    "priceBdt" DECIMAL(12,2),
    "coverUrl" VARCHAR(500),
    "coverKey" VARCHAR(500),
    "pageCount" INTEGER,
    "currentFileId" TEXT,
    "isNew" BOOLEAN NOT NULL DEFAULT false,
    "isPinned" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "downloadAllowed" BOOLEAN NOT NULL DEFAULT true,
    "readCount" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_files" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "originalKey" VARCHAR(500) NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "pageCount" INTEGER NOT NULL DEFAULT 0,
    "status" "BookFileStatus" NOT NULL DEFAULT 'UPLOADING',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "sampleKey" VARCHAR(500),
    "samplePageFrom" INTEGER,
    "samplePageTo" INTEGER,
    "keyWrapped" TEXT,
    "packageKey" VARCHAR(500),
    "packageSize" BIGINT,
    "packageSha256" VARCHAR(64),
    "textPackageKey" VARCHAR(500),
    "manifestJson" JSONB,
    "textStatus" "BookTextStatus" NOT NULL DEFAULT 'NONE',
    "approvedTextAt" TIMESTAMP(3),
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_authors" (
    "id" TEXT NOT NULL,
    "nameBn" VARCHAR(180) NOT NULL,
    "nameEn" VARCHAR(180),
    "title" VARCHAR(180),
    "degree" VARCHAR(180),
    "photoUrl" VARCHAR(500),
    "bio" TEXT,
    "doctorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_authors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_author_links" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "book_author_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_subjects" (
    "id" TEXT NOT NULL,
    "slug" VARCHAR(120) NOT NULL,
    "kind" "BookSubjectKind" NOT NULL,
    "nameBn" VARCHAR(120) NOT NULL,
    "nameEn" VARCHAR(120),
    "pictureUrl" VARCHAR(500),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_subject_links" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "book_subject_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_toc_entries" (
    "id" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "parentId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "chapterLabel" VARCHAR(40),
    "title" VARCHAR(300) NOT NULL,
    "printedPage" INTEGER,
    "pdfPage" INTEGER,
    "isSample" BOOLEAN NOT NULL DEFAULT false,
    "isEmergency" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "book_toc_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_page_texts" (
    "id" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "pdfPage" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "source" "BookPageTextSource" NOT NULL DEFAULT 'NONE',
    "editedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_page_texts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_issues" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "fileId" TEXT,
    "code" VARCHAR(60) NOT NULL,
    "severity" "BookIssueSeverity" NOT NULL,
    "message" TEXT NOT NULL,
    "acceptedById" TEXT,
    "acceptedNote" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "book_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_rights" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "ownerType" "BookRightsOwnerType" NOT NULL,
    "documentKey" VARCHAR(500),
    "documentName" VARCHAR(240),
    "validFrom" TIMESTAMP(3),
    "validTo" TIMESTAMP(3),
    "allowedUses" VARCHAR(200) NOT NULL DEFAULT 'READ',
    "authorSharePercent" INTEGER,
    "status" "BookRightsStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_rights_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_orders" (
    "id" TEXT NOT NULL,
    "orderNo" VARCHAR(32) NOT NULL,
    "userId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "priceBdt" DECIMAL(12,2) NOT NULL,
    "method" VARCHAR(12) NOT NULL,
    "status" "BookOrderStatus" NOT NULL DEFAULT 'PLACED',
    "idempotencyKey" VARCHAR(120) NOT NULL,
    "gatewayTransactionId" VARCHAR(120),
    "placedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_order_payments" (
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

    CONSTRAINT "book_order_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_entitlements" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "source" "BookEntitlementSource" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "priceBdt" DECIMAL(12,2),
    "orderId" TEXT,
    "revokedReason" TEXT,
    "revokedAt" TIMESTAMP(3),
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_entitlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_devices" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "installationId" VARCHAR(120) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "book_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_progress" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "clientId" VARCHAR(120) NOT NULL,
    "pdfPage" INTEGER NOT NULL DEFAULT 1,
    "printedPage" INTEGER,
    "percent" DECIMAL(5,2),
    "clientUpdatedAt" TIMESTAMP(3) NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_bookmarks" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "clientId" VARCHAR(120) NOT NULL,
    "pdfPage" INTEGER NOT NULL,
    "printedPage" INTEGER,
    "label" VARCHAR(200),
    "clientUpdatedAt" TIMESTAMP(3) NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_bookmarks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_notes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "clientId" VARCHAR(120) NOT NULL,
    "pdfPage" INTEGER NOT NULL,
    "printedPage" INTEGER,
    "textRange" JSONB,
    "colour" VARCHAR(20),
    "text" TEXT NOT NULL,
    "clientUpdatedAt" TIMESTAMP(3) NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_favorites" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "book_favorites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_author_follows" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "book_author_follows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_reviews" (
    "id" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stars" INTEGER NOT NULL,
    "tags" JSONB,
    "text" TEXT,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "hiddenReason" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "book_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_change_log" (
    "id" TEXT NOT NULL,
    "bookId" TEXT,
    "actorId" TEXT,
    "action" VARCHAR(80) NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "book_change_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "books_slug_key" ON "books"("slug");

-- CreateIndex
CREATE INDEX "books_status_sortOrder_idx" ON "books"("status", "sortOrder");

-- CreateIndex
CREATE INDEX "books_access_idx" ON "books"("access");

-- CreateIndex
CREATE INDEX "book_files_status_idx" ON "book_files"("status");

-- CreateIndex
CREATE UNIQUE INDEX "book_files_bookId_version_key" ON "book_files"("bookId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "book_author_links_bookId_authorId_key" ON "book_author_links"("bookId", "authorId");

-- CreateIndex
CREATE UNIQUE INDEX "book_subjects_slug_key" ON "book_subjects"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "book_subject_links_bookId_subjectId_key" ON "book_subject_links"("bookId", "subjectId");

-- CreateIndex
CREATE INDEX "book_toc_entries_fileId_sortOrder_idx" ON "book_toc_entries"("fileId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "book_page_texts_fileId_pdfPage_key" ON "book_page_texts"("fileId", "pdfPage");

-- CreateIndex
CREATE INDEX "book_issues_bookId_idx" ON "book_issues"("bookId");

-- CreateIndex
CREATE INDEX "book_rights_bookId_idx" ON "book_rights"("bookId");

-- CreateIndex
CREATE UNIQUE INDEX "book_orders_orderNo_key" ON "book_orders"("orderNo");

-- CreateIndex
CREATE UNIQUE INDEX "book_orders_idempotencyKey_key" ON "book_orders"("idempotencyKey");

-- CreateIndex
CREATE INDEX "book_orders_userId_placedAt_idx" ON "book_orders"("userId", "placedAt");

-- CreateIndex
CREATE INDEX "book_orders_bookId_idx" ON "book_orders"("bookId");

-- CreateIndex
CREATE UNIQUE INDEX "book_order_payments_merchantTransactionId_key" ON "book_order_payments"("merchantTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "book_order_payments_idempotencyKey_key" ON "book_order_payments"("idempotencyKey");

-- CreateIndex
CREATE INDEX "book_order_payments_orderId_idx" ON "book_order_payments"("orderId");

-- CreateIndex
CREATE INDEX "book_entitlements_bookId_active_idx" ON "book_entitlements"("bookId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "book_entitlements_userId_bookId_key" ON "book_entitlements"("userId", "bookId");

-- CreateIndex
CREATE UNIQUE INDEX "book_devices_userId_installationId_key" ON "book_devices"("userId", "installationId");

-- CreateIndex
CREATE INDEX "book_progress_userId_bookId_idx" ON "book_progress"("userId", "bookId");

-- CreateIndex
CREATE UNIQUE INDEX "book_progress_userId_bookId_clientId_key" ON "book_progress"("userId", "bookId", "clientId");

-- CreateIndex
CREATE INDEX "book_bookmarks_userId_bookId_idx" ON "book_bookmarks"("userId", "bookId");

-- CreateIndex
CREATE UNIQUE INDEX "book_bookmarks_userId_bookId_clientId_key" ON "book_bookmarks"("userId", "bookId", "clientId");

-- CreateIndex
CREATE INDEX "book_notes_userId_bookId_idx" ON "book_notes"("userId", "bookId");

-- CreateIndex
CREATE UNIQUE INDEX "book_notes_userId_bookId_clientId_key" ON "book_notes"("userId", "bookId", "clientId");

-- CreateIndex
CREATE UNIQUE INDEX "book_favorites_userId_bookId_key" ON "book_favorites"("userId", "bookId");

-- CreateIndex
CREATE UNIQUE INDEX "book_author_follows_userId_authorId_key" ON "book_author_follows"("userId", "authorId");

-- CreateIndex
CREATE INDEX "book_reviews_bookId_hidden_idx" ON "book_reviews"("bookId", "hidden");

-- CreateIndex
CREATE UNIQUE INDEX "book_reviews_bookId_userId_key" ON "book_reviews"("bookId", "userId");

-- CreateIndex
CREATE INDEX "book_change_log_bookId_createdAt_idx" ON "book_change_log"("bookId", "createdAt");

-- AddForeignKey
ALTER TABLE "book_files" ADD CONSTRAINT "book_files_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_author_links" ADD CONSTRAINT "book_author_links_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_author_links" ADD CONSTRAINT "book_author_links_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "book_authors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_subject_links" ADD CONSTRAINT "book_subject_links_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_subject_links" ADD CONSTRAINT "book_subject_links_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "book_subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_toc_entries" ADD CONSTRAINT "book_toc_entries_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "book_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_toc_entries" ADD CONSTRAINT "book_toc_entries_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "book_toc_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_page_texts" ADD CONSTRAINT "book_page_texts_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "book_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_order_payments" ADD CONSTRAINT "book_order_payments_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "book_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "AggDiseaseDx_key" RENAME TO "AggDiseaseDx_weekStart_upazilaKey_speciesGroup_diseaseCode__key";

-- RenameIndex
ALTER INDEX "AggMedicineUsage_key" RENAME TO "AggMedicineUsage_periodMonth_upazilaKey_speciesGroup_brandI_key";

-- RenameIndex
ALTER INDEX "AggSemenUsage_key" RENAME TO "AggSemenUsage_periodMonth_upazilaKey_breedKey_providerId_bu_key";

-- RenameIndex
ALTER INDEX "AiKnowledgeEmbeddingChunk_knowledgeEntryId_chunkIndex_entryVers" RENAME TO "AiKnowledgeEmbeddingChunk_knowledgeEntryId_chunkIndex_entry_key";

-- RenameIndex
ALTER INDEX "AiUsageCustomerDailyRollup_bucketDate_customerId_feature_provid" RENAME TO "AiUsageCustomerDailyRollup_bucketDate_customerId_feature_pr_key";

-- RenameIndex
ALTER INDEX "AiUsageMonthlyRollup_bucketMonth_dimensionType_dimensionId_prov" RENAME TO "AiUsageMonthlyRollup_bucketMonth_dimensionType_dimensionId__key";

-- RenameIndex
ALTER INDEX "AiUsageUserDailyRollup_bucketDate_userId_feature_provider_model" RENAME TO "AiUsageUserDailyRollup_bucketDate_userId_feature_provider_m_key";

-- RenameIndex
ALTER INDEX "ClinicalVerificationEvent_domain_entityType_entityId_createdAt_" RENAME TO "ClinicalVerificationEvent_domain_entityType_entityId_create_idx";

-- RenameIndex
ALTER INDEX "DewormSponsorEvent_genericKey_dosageForm_speciesFamily_createdA" RENAME TO "DewormSponsorEvent_genericKey_dosageForm_speciesFamily_crea_idx";

-- RenameIndex
ALTER INDEX "FeedIngredientSpec_ingredientCode_scope_supplierCode_batchKey_k" RENAME TO "FeedIngredientSpec_ingredientCode_scope_supplierCode_batchK_key";

-- RenameIndex
ALTER INDEX "admin_analytics_scopes_userId_scopeLevel_organizationId_branchI" RENAME TO "admin_analytics_scopes_userId_scopeLevel_organizationId_bra_key";

-- RenameIndex
ALTER INDEX "ai_api_keys_provider_id_scope_key_isPrimary_idx" RENAME TO "ai_api_keys_providerId_scopeKey_isPrimary_idx";

-- RenameIndex
ALTER INDEX "di_outbreak_aggregates_diseaseSlug_divisionId_districtId_agg_ke" RENAME TO "di_outbreak_aggregates_diseaseSlug_divisionId_districtId_ag_key";

-- RenameIndex
ALTER INDEX "MedicineBrand_verification_idx" RENAME TO "medicine_brands_verification_idx";

-- RenameIndex
ALTER INDEX "vk_medicine_knowledge_graph_edges_edgeType_fromEntitySlug_toEnt" RENAME TO "vk_medicine_knowledge_graph_edges_edgeType_fromEntitySlug_t_key";
