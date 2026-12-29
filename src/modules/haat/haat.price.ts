import { getPrisma } from '../../shared/database/prisma.js';
import { askingPriceRange, pickPriceReference, priceFromReference } from './haat.rules.js';

export type PriceHelp = { min: number; max: number; basis: 'PER_KG_LIVE' | 'PER_HEAD' | 'ASKING_90_DAYS'; source: string | null; effectiveDate: string | null };

export type PriceSubject = {
  species: string;
  breed: string | null;
  sex: string | null;
  ageDays: number | null;
  weightKg: number;
};

/** Admin reference first, then the asking prices of similar animals sold in 90 days. Never an invented figure. */
export async function priceHelp(subject: PriceSubject): Promise<PriceHelp | null> {
  const db = getPrisma();
  const rows = await db.haatPriceReference.findMany({
    where: { species: subject.species, district: null, effectiveDate: { lte: new Date() } },
    orderBy: { effectiveDate: 'desc' },
    take: 200,
  });
  const reference = pickPriceReference(rows, subject);
  if (reference) {
    const range = priceFromReference(reference.basis, Number(reference.minBdt), Number(reference.maxBdt), subject.weightKg);
    if (range) {
      return {
        ...range,
        basis: reference.basis as 'PER_KG_LIVE' | 'PER_HEAD',
        source: reference.source,
        effectiveDate: reference.effectiveDate.toISOString().slice(0, 10),
      };
    }
  }
  if (!subject.breed) return null;
  const sold = await db.haatListing.findMany({
    where: {
      status: 'SOLD',
      speciesCode: subject.species,
      breedCode: subject.breed,
      priceBdt: { not: null },
      weightKg: { not: null },
      updatedAt: { gte: new Date(Date.now() - 90 * 86_400_000) },
    },
    select: { priceBdt: true },
    take: 500,
  });
  const range = askingPriceRange(sold.map((r) => Number(r.priceBdt)));
  return range ? { ...range, basis: 'ASKING_90_DAYS', source: null, effectiveDate: null } : null;
}
