-- Allow mobile-only customer accounts. PostgreSQL UNIQUE permits multiple NULLs;
-- existing email values and uniqueness remain unchanged.
ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;
