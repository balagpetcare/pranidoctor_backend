-- AlterEnum
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'PARTNER_PROFILE_PHOTO';
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'PARTNER_PROFILE_COVER';

-- CreateTable
CREATE TABLE "PartnerPublicProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "photoFileId" TEXT,
    "coverFileId" TEXT,
    "pendingPhotoFileId" TEXT,
    "pendingCoverFileId" TEXT,
    "photoNote" TEXT,
    "coverNote" TEXT,
    "mediaSubmittedAt" TIMESTAMP(3),
    "workplaceName" TEXT,
    "workplaceAddress" TEXT,
    "district" TEXT,
    "upazila" TEXT,
    "unionName" TEXT,
    "village" TEXT,
    "addressLine" TEXT,
    "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "specialities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "experiences" JSONB,
    "education" JSONB,
    "links" JSONB,
    "visibility" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerPublicProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartnerPublicProfile_userId_key" ON "PartnerPublicProfile"("userId");
CREATE INDEX "PartnerPublicProfile_pendingPhotoFileId_idx" ON "PartnerPublicProfile"("pendingPhotoFileId");
CREATE INDEX "PartnerPublicProfile_pendingCoverFileId_idx" ON "PartnerPublicProfile"("pendingCoverFileId");

-- AddForeignKey
ALTER TABLE "PartnerPublicProfile" ADD CONSTRAINT "PartnerPublicProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
