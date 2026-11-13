-- Partner verification documents (doctor / AI technician / health worker).
ALTER TYPE "MobileUploadPurpose" ADD VALUE 'PARTNER_DOCUMENT';

CREATE TYPE "PartnerApplicantRole" AS ENUM ('DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER');

CREATE TYPE "PartnerDocumentType" AS ENUM (
  'NID_FRONT', 'NID_BACK', 'SELFIE', 'BVC_CERTIFICATE', 'DEGREE_CERTIFICATE',
  'TRAINING_CERTIFICATE', 'AI_CERTIFICATE', 'EXPERIENCE_PROOF', 'SIGNATURE',
  'STAMP_SEAL', 'ORGANIZATION_ID', 'OTHER'
);

CREATE TYPE "PartnerDocumentReviewStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');

CREATE TABLE "PartnerDocument" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" "PartnerApplicantRole" NOT NULL,
  "type" "PartnerDocumentType" NOT NULL,
  "title" TEXT,
  "uploadedFileId" TEXT NOT NULL,
  "reviewStatus" "PartnerDocumentReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "reviewNote" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PartnerDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PartnerDocument_uploadedFileId_key" ON "PartnerDocument"("uploadedFileId");
CREATE INDEX "PartnerDocument_userId_role_idx" ON "PartnerDocument"("userId", "role");
CREATE INDEX "PartnerDocument_reviewStatus_idx" ON "PartnerDocument"("reviewStatus");

ALTER TABLE "PartnerDocument" ADD CONSTRAINT "PartnerDocument_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PartnerDocument" ADD CONSTRAINT "PartnerDocument_uploadedFileId_fkey"
  FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
