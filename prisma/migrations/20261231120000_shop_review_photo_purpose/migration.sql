-- Shop review photos are shown to every customer on the product page, so the purpose joins the
-- public download list. PostgreSQL 12+ lets ADD VALUE run inside the migration transaction.
ALTER TYPE "MobileUploadPurpose" ADD VALUE IF NOT EXISTS 'SHOP_REVIEW_PHOTO';
