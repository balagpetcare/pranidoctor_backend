import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { deliveryAllowedForCategory } from './offering-delivery.rules.js';

export async function offeringDeliveryAllowed(
  catalogId: string | null,
  mode: string,
  db: Pick<Prisma.TransactionClient, 'serviceCatalogItem'> = getPrisma(),
): Promise<boolean> {
  if (!catalogId) return true;
  const item = await db.serviceCatalogItem.findUnique({ where: { id: catalogId }, select: { category: true } });
  return !!item && deliveryAllowedForCategory(item.category, mode);
}
