-- Enterprise bull dossier (1/2) — enum domain only.
--
-- Kept in its own migration because PostgreSQL cannot use a value added by `ALTER TYPE ... ADD VALUE` in the
-- same transaction that added it (the tables migration that follows writes columns whose defaults imply these
-- types). Additive only: no data is rewritten.

-- A station assembles a dossier over days; `DRAFT` is the state before it is queued for the council.
ALTER TYPE "SemenBullStatus" ADD VALUE IF NOT EXISTS 'DRAFT';

-- Bull media purposes. Kept distinct from the admin template purposes so the public download branch can publish
-- a bull photo without also publishing an admin upload, and so the size/MIME gates stay per-purpose.
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'SEMEN_BULL_PHOTO';
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'SEMEN_BULL_VIDEO';
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'SEMEN_BULL_DOCUMENT';

CREATE TYPE "SemenBullMediaKind" AS ENUM ('PHOTO', 'VIDEO', 'DOCUMENT');
CREATE TYPE "SemenBullMediaRole" AS ENUM ('COVER', 'GALLERY', 'PEDIGREE_CERTIFICATE', 'HEALTH_CERTIFICATE', 'GENOMIC_REPORT', 'OWNERSHIP_PROOF', 'PROGENY_PROOF', 'SHOW_AWARD');
CREATE TYPE "SemenBullMediaStatus" AS ENUM ('DRAFT', 'APPROVED', 'REJECTED');
CREATE TYPE "SemenBullEventKind" AS ENUM ('CALVING', 'BREEDING', 'HEALTH_TEST', 'VACCINATION', 'EVALUATION', 'SHOW', 'AWARD', 'RELOCATION', 'NOTE');
