-- Owner-entered deworming history: optional typed medicine name, date precision, reported yearly count.
ALTER TABLE "DewormEvent"
  ADD COLUMN "ownerTypedName" VARCHAR(80),
  ADD COLUMN "datePrecision" VARCHAR(8) NOT NULL DEFAULT 'EXACT',
  ADD COLUMN "reportedTimesLastYear" SMALLINT;
