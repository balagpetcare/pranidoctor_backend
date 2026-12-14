-- Optional photo of a breed, shown in the breed picker. Idempotent.
ALTER TABLE "AnimalBreed" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;
