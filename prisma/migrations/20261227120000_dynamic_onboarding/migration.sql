-- Additive dynamic onboarding persistence. No existing rows or tables are removed.
CREATE TABLE "OnboardingProgress" (
  "id" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "app" TEXT NOT NULL,
  "workflowKey" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'NOT_STARTED',
  "currentStep" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OnboardingProgress_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OnboardingAnswer" (
  "id" TEXT NOT NULL,
  "progressId" TEXT NOT NULL,
  "stepId" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OnboardingAnswer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OnboardingProgress_subjectId_app_workflowKey_version_key"
  ON "OnboardingProgress"("subjectId", "app", "workflowKey", "version");
CREATE INDEX "OnboardingProgress_subjectId_app_workflowKey_idx"
  ON "OnboardingProgress"("subjectId", "app", "workflowKey");
CREATE UNIQUE INDEX "OnboardingAnswer_progressId_stepId_key"
  ON "OnboardingAnswer"("progressId", "stepId");
ALTER TABLE "OnboardingAnswer" ADD CONSTRAINT "OnboardingAnswer_progressId_fkey"
  FOREIGN KEY ("progressId") REFERENCES "OnboardingProgress"("id") ON DELETE CASCADE ON UPDATE CASCADE;
