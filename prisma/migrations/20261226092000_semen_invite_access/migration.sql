-- Semen company portal — invite access carrier.
--
-- The inviter chooses a preset (and therefore the member's access) when sending the invite, so the invite row
-- has to carry it until acceptance. Additive, defaults keep every existing invite exactly as it behaves today.

ALTER TABLE "OrganizationInvite"
  ADD COLUMN "preset" VARCHAR(32),
  ADD COLUMN "extraPermissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "deniedPermissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
