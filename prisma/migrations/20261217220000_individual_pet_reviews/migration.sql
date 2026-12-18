-- Preserve legacy evidence for review. Legacy joint approvals cannot establish
-- species-specific evidence, so active PET tracks enter the review queue.
ALTER TABLE "DoctorTrack" ADD COLUMN "petReviews" JSONB NOT NULL DEFAULT '{}';

UPDATE "DoctorTrack" AS t
SET "petReviews" = COALESCE((
  SELECT jsonb_object_agg(s.species, jsonb_build_object(
    'status', CASE WHEN t."status"::text = 'ACTIVE' THEN 'PENDING_VERIFICATION' ELSE t."status"::text END,
    'reviewNote', t."reviewNote",
    'reviewedAt', NULL,
    'submittedAt', t."createdAt",
    'practiceName', t."practiceName",
    'practiceType', t."practiceType",
    'practiceAddress', t."practiceAddress",
    'practiceLicenseNo', t."practiceLicenseNo",
    'yearsPracticing', t."yearsPracticing",
    'monthlyCases', t."monthlyCases",
    'legacy', true
  ))
  FROM (SELECT DISTINCT unnest(t."petSpecies") AS species) s
  WHERE s.species IN ('cat', 'dog', 'bird', 'other_pet')
), '{}'::jsonb),
  "petSpecies" = ARRAY[]::text[],
  "status" = CASE WHEN t."status"::text = 'ACTIVE' THEN 'PENDING_VERIFICATION'::"ProviderStatus" ELSE t."status" END,
  "reviewedAt" = CASE WHEN t."status"::text = 'ACTIVE' THEN NULL ELSE t."reviewedAt" END
WHERE t."kind"::text = 'PET';
