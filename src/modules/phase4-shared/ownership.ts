import { prisma } from '@/lib/prisma.js';

export class OwnershipError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'FORBIDDEN',
    message: string,
  ) {
    super(message);
    this.name = 'OwnershipError';
  }
}

const ENGINE_SPECIES: Record<string, 'COW' | 'BUFFALO' | 'GOAT' | 'SHEEP' | 'OTHER'> = {
  COW: 'COW',
  BUFFALO: 'BUFFALO',
  GOAT: 'GOAT',
  SHEEP: 'SHEEP',
};

/**
 * Loads an animal the customer owns, in the shape the feed engines expect.
 * (Function name kept for the feed modules; the data now comes from the unified Animal registry.)
 */
export async function assertLivestockOwned(
  customerId: string,
  livestockId: string,
  options?: { deploymentBranch?: string | null },
) {
  void options;
  const row = await prisma.animal.findFirst({
    where: { id: livestockId, ownerId: customerId, deletedAt: null },
    select: {
      id: true,
      farmId: true,
      sex: true,
      dateOfBirth: true,
      species: { select: { code: true, kind: true } },
      farm: { select: { subType: true } },
      measurements: { where: { weightKg: { not: null } }, orderBy: { measuredAt: 'desc' }, take: 1, select: { weightKg: true } },
    },
  });
  if (!row) throw new OwnershipError('NOT_FOUND', 'Animal not found');
  const subType = (row.farm?.subType ?? '').toUpperCase();
  const purpose =
    row.species.kind === 'PET'
      ? ('PET' as const)
      : subType.includes('DAIRY')
        ? ('DAIRY' as const)
        : subType.includes('FATTEN') || subType.includes('BEEF') || subType.includes('MEAT')
          ? ('MEAT' as const)
          : ('OTHER' as const);
  return {
    id: row.id,
    farmRef: row.farmId,
    species: ENGINE_SPECIES[row.species.code] ?? ('OTHER' as const),
    gender: row.sex === 'MALE' ? ('MALE' as const) : row.sex === 'FEMALE' ? ('FEMALE' as const) : ('UNKNOWN' as const),
    weightKg: row.measurements[0]?.weightKg ?? null,
    healthStatus: 'UNKNOWN' as const,
    pregnancyStatus: null,
    purpose,
    dateOfBirth: row.dateOfBirth,
  };
}

export async function assertFeedInventoryOwned(
  customerId: string,
  feedInventoryId: string,
) {
  const row = await prisma.feedInventory.findFirst({
    where: { id: feedInventoryId, customerId, deletedAt: null },
  });
  if (!row) throw new OwnershipError('NOT_FOUND', 'Feed inventory not found');
  return row;
}

export async function assertFeedItemExists(feedItemId: string) {
  const row = await prisma.feedItem.findFirst({
    where: { id: feedItemId, isActive: true },
    include: { nutrition: true },
  });
  if (!row) throw new OwnershipError('NOT_FOUND', 'Feed item not found');
  return row;
}
