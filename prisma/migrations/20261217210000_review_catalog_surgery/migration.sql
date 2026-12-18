-- Previously catalog offerings were automatically approved. Require an explicit admin
-- decision for surgery offerings. Existing booking records remain unchanged.
UPDATE "ProviderServiceOffering" AS o
SET "approval" = 'PENDING', "approvalNote" = NULL
FROM "ServiceCatalogItem" AS c
WHERE o."catalogId" = c."id" AND c."category" = 'SURGERY'
  AND o."approval" = 'APPROVED';
