import { getPrisma } from '../../shared/database/prisma.js';
import { notifyUser } from '../service-flow/notify.service.js';

export async function expireHaatListings(now = new Date()): Promise<number> {
  const result = await getPrisma().haatListing.updateMany({
    where: { status: { in: ['PENDING', 'ACTIVE', 'SUSPENDED'] }, expiresAt: { lt: now } },
    data: { status: 'EXPIRED' },
  });
  return result.count;
}

/** An animal that died, was sold, deleted, moved to the sick pen or changed owner cannot stay on sale. */
export async function closeListingsOfUnavailableAnimals(): Promise<number> {
  const db = getPrisma();
  const rows = await db.haatListing.findMany({
    where: {
      status: { in: ['PENDING', 'ACTIVE'] },
      category: { type: 'ANIMAL' },
      OR: [{ animalId: null }, { animal: { OR: [{ status: { not: 'ACTIVE' } }, { deletedAt: { not: null } }, { stage: 'SICK_ISOLATED' }] } }],
    },
    select: { id: true, sellerId: true, title: true },
    take: 200,
  });
  let closed = 0;
  for (const row of rows) {
    const { count } = await db.haatListing.updateMany({
      where: { id: row.id, status: { in: ['PENDING', 'ACTIVE'] } },
      data: { status: 'CLOSED', rejectReason: 'প্রাণীটির অবস্থা বদলেছে, তাই বিজ্ঞাপন বন্ধ হয়েছে।' },
    });
    if (!count) continue;
    closed += count;
    await notifyUser({ userId: row.sellerId, title: 'হাটের বিজ্ঞাপন বন্ধ হয়েছে', body: `"${row.title}" বন্ধ হয়েছে, কারণ প্রাণীটির অবস্থা বদলেছে।`, event: 'HAAT_LISTING_CLOSED' });
  }
  return closed;
}

export function startHaatExpiryWorker(intervalMs = 5 * 60_000, onError?: (error: unknown) => void): NodeJS.Timeout {
  const run = async (): Promise<void> => {
    await expireHaatListings();
    await closeListingsOfUnavailableAnimals();
  };
  const timer = setInterval(() => {
    run().catch((error: unknown) => onError?.(error));
  }, intervalMs);
  timer.unref?.();
  return timer;
}
