-- Repeats 20261228170000_haat_withdrawal_notice for databases where that ran before the table existed. Safe to run twice.
ALTER TABLE "HaatListing" ADD COLUMN IF NOT EXISTS "medicineGivenRecently" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS "withdrawalMeatUntil" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "withdrawalMilkUntil" TIMESTAMP(3);
