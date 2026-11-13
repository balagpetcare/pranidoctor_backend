-- Service descriptions are now sanitized rich-text HTML (TipTap in the admin panel); the visible-text
-- limit (3000 characters) is enforced in the application, so the column no longer caps at 1000.
ALTER TABLE "ServiceCatalogItem" ALTER COLUMN "description" TYPE TEXT;
ALTER TABLE "ProviderServiceOffering" ALTER COLUMN "description" TYPE TEXT;
