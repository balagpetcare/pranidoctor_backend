-- The bull a semen service template sells.
--
-- Until now a template carried a provider and a product kind but no bull, so "which templates list this bull"
-- could only be guessed from a free-text name. That guess is what the consolidated per-bull view needs to stop
-- making: a bull's listings, their price, their approval state and whether they are bookable are one query away.
--
-- Additive and safe on a live database:
--   * `bullId` is nullable, so every existing template stays valid with no backfill and no downtime;
--   * the foreign key is `ON DELETE SET NULL` — retiring a bull unpublishes its listings instead of deleting
--     them, and never blocks the bull delete;
--   * the index makes the per-bull lookup (the new view's primary access path) a plain index scan.
--
-- Nothing is enforced at the DB level about the bull belonging to the same provider as the template: providers
-- are not a database-level partition of `SemenBull`, and the check lives in `semen-template-bull.service.ts`
-- where the failure can carry a readable message.

-- AlterTable
ALTER TABLE "SemenServiceTemplate" ADD COLUMN "bullId" TEXT;

-- CreateIndex
CREATE INDEX "SemenServiceTemplate_bullId_idx" ON "SemenServiceTemplate"("bullId");

-- AddForeignKey
ALTER TABLE "SemenServiceTemplate" ADD CONSTRAINT "SemenServiceTemplate_bullId_fkey" FOREIGN KEY ("bullId") REFERENCES "SemenBull"("id") ON DELETE SET NULL ON UPDATE CASCADE;
