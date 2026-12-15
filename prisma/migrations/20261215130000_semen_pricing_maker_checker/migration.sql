ALTER TABLE "SemenServiceTemplate"
  ADD COLUMN "pendingChangeJson" JSONB,
  ADD COLUMN "pendingChangeHash" VARCHAR(128),
  ADD COLUMN "submittedById" TEXT;
