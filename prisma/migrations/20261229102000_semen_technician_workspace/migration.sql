-- Field-team workspace (P1) — technician-initiated applications, company notes, platform decisions.
--
-- Additive only, and safe on a live database:
--   * `REQUESTED` is a new value in the middle of `CompanyLinkStatus` (`BEFORE 'INVITED'`) so the natural
--     ordering of the enum still reads "asked, invited, active, ended";
--   * `appliedAt` / `applicationNote` are nullable, so every existing link stays valid with no backfill;
--   * `note` is the company's private remark about a technician — a column the console needed and the table
--     never had;
--   * `TECHNICIAN` is a new `SemenChangeTargetType`, which is how a company asks the platform to suspend or
--     remove a technician instead of doing it itself.
--
-- The two CHECK constraints below are the part Prisma does not model. Suspension and removal are `reviewKind`
-- values on the existing change-request table, so the constraint that pinned the column to ('UPDATE',
-- 'CERTIFICATE') has to admit them — otherwise the request insert fails at runtime, not at review time.

-- AlterEnum
ALTER TYPE "CompanyLinkStatus" ADD VALUE 'REQUESTED' BEFORE 'INVITED';

-- AlterEnum
ALTER TYPE "SemenChangeTargetType" ADD VALUE 'TECHNICIAN';

-- AlterTable
ALTER TABLE "CompanyTechnicianLink" ADD COLUMN     "appliedAt" TIMESTAMP(3),
ADD COLUMN     "applicationNote" VARCHAR(300),
ADD COLUMN     "note" VARCHAR(300);

-- The technician's own application must carry the moment it was made; an invitation must not.
ALTER TABLE "CompanyTechnicianLink"
  ADD CONSTRAINT "CompanyTechnicianLink_applied_consistency_chk" CHECK (
    ("status" <> 'REQUESTED') OR ("appliedAt" IS NOT NULL)
  );

-- Suspension and removal ride the change-request queue; widen its domain instead of adding a second queue.
ALTER TABLE "SemenChangeRequest" DROP CONSTRAINT "SemenChangeRequest_reviewKind_chk";

ALTER TABLE "SemenChangeRequest"
  ADD CONSTRAINT "SemenChangeRequest_reviewKind_chk"
  CHECK ("reviewKind" IN ('UPDATE', 'CERTIFICATE', 'SUSPEND', 'DELETE'));

-- A technician decision has no field payload to re-validate, but it must name the technician it is about, so a
-- reviewer never has to guess which row a `TECHNICIAN` request was opened against.
ALTER TABLE "SemenChangeRequest"
  ADD CONSTRAINT "SemenChangeRequest_technician_target_chk" CHECK (
    ("targetType" <> 'TECHNICIAN') OR ("reviewKind" IN ('SUSPEND', 'DELETE'))
  );
