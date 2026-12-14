-- Upload purpose for breed photos managed from the admin panel. Idempotent.
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'ADMIN_ANIMAL_BREED_IMAGE';
