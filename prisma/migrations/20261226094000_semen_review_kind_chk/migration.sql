-- Semen change requests — review-kind domain (P2).
--
-- `reviewKind` drives what the admin queue renders and which patch builder re-validates the stored proposal, so a
-- value outside the two the code understands would be an unhandled branch at approval time. A CHECK is cheaper
-- than defending against a third value in three places.
--
-- Additive only: one constraint, no rewrite of existing rows (the column already defaults to 'UPDATE' and the two
-- writers only emit 'UPDATE' or 'CERTIFICATE').

ALTER TABLE "SemenChangeRequest"
  ADD CONSTRAINT "SemenChangeRequest_reviewKind_chk"
  CHECK ("reviewKind" IN ('UPDATE', 'CERTIFICATE'));
