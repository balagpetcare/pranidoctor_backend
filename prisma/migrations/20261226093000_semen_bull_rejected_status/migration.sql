-- Semen company portal - a bull review can end in rejection.
--
-- The company creates its own bulls and an admin decides. `SemenBatchStatus` already carries REJECTED for the
-- same decision on batches; bulls had no comparable terminal state, so a rejected bull had nowhere to go except
-- back into the review queue. Additive enum value, no data change.

ALTER TYPE "SemenBullStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
