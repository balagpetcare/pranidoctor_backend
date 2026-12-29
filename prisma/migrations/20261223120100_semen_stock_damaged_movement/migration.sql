-- Damage write-off for a technician's own straws. Additive enum value only; no existing value changes.
-- PostgreSQL 12+ allows ADD VALUE inside a transaction as long as the new value is not used in it.
ALTER TYPE "SemenStockMovementType" ADD VALUE IF NOT EXISTS 'DAMAGED';
