CREATE TABLE "DoctorEmergencyReview" (
  "doctorProfileId" TEXT NOT NULL PRIMARY KEY,
  "requestedScopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "approvedScopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "applicationNote" TEXT,
  "reviewNote" TEXT,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DoctorEmergencyReview_doctorProfileId_fkey" FOREIGN KEY ("doctorProfileId")
    REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DoctorEmergencyReview_status_check" CHECK ("status" IN ('PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED'))
);
