-- Additive only. Two nullable columns, default NULL / empty array; nothing existing changes.
ALTER TABLE "TelemedConsultation" ADD COLUMN IF NOT EXISTS "speciesChangeLog" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "TelemedQuestionItem" ADD COLUMN IF NOT EXISTS "flags" JSONB;
