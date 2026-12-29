-- This folder sorts before 20270103090000_haat_marketplace, which creates the table. On a new database the table is
-- therefore missing here; 20270105100000_haat_withdrawal_columns adds the columns afterwards.
ALTER TABLE IF EXISTS "HaatListing" ADD COLUMN IF NOT EXISTS "medicineGivenRecently" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS "withdrawalMeatUntil" TIMESTAMP(3), ADD COLUMN IF NOT EXISTS "withdrawalMilkUntil" TIMESTAMP(3);
