-- Centralized media management: assets, variants, upload sessions, processing jobs, grants, audit.
-- Purely additive: new enums/tables/indexes/FKs and new MobileUploadPurpose values. No existing data is touched.
-- NOTE: ALTER TYPE ... ADD VALUE inside a transaction requires PostgreSQL 12+ (production runs 16 per docker-compose).

-- AlterEnum
ALTER TYPE "MobileUploadPurpose" ADD VALUE 'GENERAL_MEDIA';
ALTER TYPE "MobileUploadPurpose" ADD VALUE 'MEDICAL_RECORD';
ALTER TYPE "MobileUploadPurpose" ADD VALUE 'DIAGNOSTIC_REPORT';
ALTER TYPE "MobileUploadPurpose" ADD VALUE 'PRESCRIPTION_ATTACHMENT';
ALTER TYPE "MobileUploadPurpose" ADD VALUE 'EDUCATIONAL_CONTENT';
ALTER TYPE "MobileUploadPurpose" ADD VALUE 'PRODUCT_MEDIA';
ALTER TYPE "MobileUploadPurpose" ADD VALUE 'LIVESTOCK_IMAGE';

-- CreateEnum
CREATE TYPE "MediaKind" AS ENUM ('IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "MediaAssetStatus" AS ENUM ('UPLOADING', 'UPLOADED', 'QUEUED', 'PROCESSING', 'READY', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "MediaUploadMode" AS ENUM ('SINGLE', 'MULTIPART');

-- CreateEnum
CREATE TYPE "MediaUploadStatus" AS ENUM ('INITIATED', 'UPLOADING', 'COMPLETING', 'COMPLETED', 'ABORTED', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "MediaJobType" AS ENUM ('IMAGE_OPTIMIZE', 'VIDEO_HLS', 'AUDIO_OPTIMIZE');

-- CreateEnum
CREATE TYPE "MediaJobStatus" AS ENUM ('QUEUED', 'ACTIVE', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MediaVariantKind" AS ENUM ('HLS_RENDITION', 'THUMBNAIL', 'OPTIMIZED_IMAGE', 'POSTER', 'AUDIO_PLAYBACK');

-- CreateEnum
CREATE TYPE "MediaAccessLevel" AS ENUM ('VIEW', 'DOWNLOAD', 'MANAGE');

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL,
    "uploadedFileId" TEXT,
    "kind" "MediaKind" NOT NULL,
    "status" "MediaAssetStatus" NOT NULL DEFAULT 'UPLOADING',
    "purpose" "MobileUploadPurpose" NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "uploadedByUserId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "originalKey" TEXT NOT NULL,
    "sha256" VARCHAR(64),
    "relatedType" VARCHAR(64),
    "relatedId" VARCHAR(64),
    "durationMs" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "videoCodec" VARCHAR(32),
    "audioCodec" VARCHAR(32),
    "bitRate" INTEGER,
    "hlsMasterKey" TEXT,
    "posterKey" TEXT,
    "processingProgress" INTEGER NOT NULL DEFAULT 0,
    "processingError" TEXT,
    "processedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaVariant" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "kind" "MediaVariantKind" NOT NULL,
    "label" VARCHAR(32) NOT NULL,
    "key" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "bitrateKbps" INTEGER,
    "sizeBytes" BIGINT,
    "segmentCount" INTEGER,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaUpload" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "mode" "MediaUploadMode" NOT NULL,
    "status" "MediaUploadStatus" NOT NULL DEFAULT 'INITIATED',
    "storageKey" TEXT NOT NULL,
    "storageUploadId" TEXT,
    "declaredMime" TEXT,
    "sizeBytes" BIGINT NOT NULL,
    "partSizeBytes" INTEGER,
    "partCount" INTEGER,
    "clientSha256" VARCHAR(64),
    "idempotencyKey" VARCHAR(80),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "abortedAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaUpload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaProcessingJob" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "type" "MediaJobType" NOT NULL,
    "status" "MediaJobStatus" NOT NULL DEFAULT 'QUEUED',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "idempotencyKey" TEXT NOT NULL,
    "queueJobId" TEXT,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaProcessingJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaAccessPermission" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "granteeUserId" TEXT,
    "granteeRole" VARCHAR(32),
    "access" "MediaAccessLevel" NOT NULL DEFAULT 'VIEW',
    "grantedByUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAccessPermission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaAuditLog" (
    "id" TEXT NOT NULL,
    "assetId" TEXT,
    "actorUserId" TEXT,
    "action" VARCHAR(48) NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_uploadedFileId_key" ON "MediaAsset"("uploadedFileId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_originalKey_key" ON "MediaAsset"("originalKey");

-- CreateIndex
CREATE INDEX "MediaAsset_ownerUserId_createdAt_idx" ON "MediaAsset"("ownerUserId", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAsset_status_idx" ON "MediaAsset"("status");

-- CreateIndex
CREATE INDEX "MediaAsset_kind_status_idx" ON "MediaAsset"("kind", "status");

-- CreateIndex
CREATE INDEX "MediaAsset_purpose_idx" ON "MediaAsset"("purpose");

-- CreateIndex
CREATE INDEX "MediaAsset_relatedType_relatedId_idx" ON "MediaAsset"("relatedType", "relatedId");

-- CreateIndex
CREATE INDEX "MediaAsset_createdAt_idx" ON "MediaAsset"("createdAt");

-- CreateIndex
CREATE INDEX "MediaVariant_assetId_idx" ON "MediaVariant"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaVariant_assetId_kind_label_key" ON "MediaVariant"("assetId", "kind", "label");

-- CreateIndex
CREATE INDEX "MediaUpload_assetId_idx" ON "MediaUpload"("assetId");

-- CreateIndex
CREATE INDEX "MediaUpload_status_expiresAt_idx" ON "MediaUpload"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "MediaUpload_ownerUserId_idempotencyKey_key" ON "MediaUpload"("ownerUserId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "MediaProcessingJob_idempotencyKey_key" ON "MediaProcessingJob"("idempotencyKey");

-- CreateIndex
CREATE INDEX "MediaProcessingJob_assetId_idx" ON "MediaProcessingJob"("assetId");

-- CreateIndex
CREATE INDEX "MediaProcessingJob_status_createdAt_idx" ON "MediaProcessingJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAccessPermission_assetId_idx" ON "MediaAccessPermission"("assetId");

-- CreateIndex
CREATE INDEX "MediaAccessPermission_granteeUserId_idx" ON "MediaAccessPermission"("granteeUserId");

-- CreateIndex
CREATE INDEX "MediaAuditLog_assetId_createdAt_idx" ON "MediaAuditLog"("assetId", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAuditLog_actorUserId_createdAt_idx" ON "MediaAuditLog"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAuditLog_action_createdAt_idx" ON "MediaAuditLog"("action", "createdAt");

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_uploadedFileId_fkey" FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaVariant" ADD CONSTRAINT "MediaVariant_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaUpload" ADD CONSTRAINT "MediaUpload_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaProcessingJob" ADD CONSTRAINT "MediaProcessingJob_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAccessPermission" ADD CONSTRAINT "MediaAccessPermission_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAuditLog" ADD CONSTRAINT "MediaAuditLog_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
