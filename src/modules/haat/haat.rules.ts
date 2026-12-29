export type ListingStatus =
  | 'DRAFT'
  | 'PENDING'
  | 'ACTIVE'
  | 'SOLD'
  | 'CLOSED'
  | 'EXPIRED'
  | 'REJECTED'
  | 'SUSPENDED';

const transitions: Record<ListingStatus, ListingStatus[]> = {
  DRAFT: ['PENDING', 'CLOSED'],
  PENDING: ['ACTIVE', 'REJECTED', 'CLOSED'],
  REJECTED: ['PENDING', 'CLOSED'],
  ACTIVE: ['SOLD', 'CLOSED', 'SUSPENDED'],
  SOLD: [],
  CLOSED: [],
  EXPIRED: [],
  SUSPENDED: ['ACTIVE', 'CLOSED'],
};

export const canTransition = (from: ListingStatus, to: ListingStatus): boolean =>
  transitions[from].includes(to);

export const canRevealSellerPhone = (input: {
  requestStatus: string;
  revealPhone: boolean;
  callerId: string;
  buyerId: string;
  sellerId: string;
  phoneRevealEnabled: boolean;
}): boolean =>
  input.phoneRevealEnabled &&
  input.requestStatus === 'ACCEPTED' &&
  input.revealPhone &&
  input.callerId === input.buyerId &&
  input.callerId !== input.sellerId;

export const roundThousand = (n: number): number => Math.round(n / 1000) * 1000;
export const priceFromReference = (basis: string, min: number, max: number, weightKg: number): { min: number; max: number } | null => {
  if (basis === 'PER_HEAD') return { min: roundThousand(min), max: roundThousand(max) };
  if (basis === 'PER_KG_LIVE' && weightKg > 0) return { min: roundThousand(weightKg * min), max: roundThousand(weightKg * max) };
  return null;
};

type ReferenceRow = { breed: string | null; sex: string | null; minAgeDays: number | null; maxAgeDays: number | null; effectiveDate: Date };
/** Every field set on a reference must match the animal; among the matches the most specific wins, then the newest. */
export function pickPriceReference<T extends ReferenceRow>(
  rows: T[],
  animal: { breed: string | null; sex: string | null; ageDays: number | null },
): T | null {
  const matches = rows.filter(
    (r) =>
      (r.breed == null || r.breed === animal.breed) &&
      (r.sex == null || r.sex === animal.sex) &&
      (r.minAgeDays == null || (animal.ageDays != null && animal.ageDays >= r.minAgeDays)) &&
      (r.maxAgeDays == null || (animal.ageDays != null && animal.ageDays <= r.maxAgeDays)),
  );
  const score = (r: T) => (r.breed ? 4 : 0) + (r.sex ? 2 : 0) + (r.minAgeDays != null || r.maxAgeDays != null ? 1 : 0);
  return [...matches].sort((a, b) => score(b) - score(a) || b.effectiveDate.getTime() - a.effectiveDate.getTime())[0] ?? null;
}

/** Middle half of at least five asking prices; fewer than five says nothing. */
export function askingPriceRange(prices: number[]): { min: number; max: number } | null {
  const sorted = prices.filter((p) => p > 0).sort((a, b) => a - b);
  if (sorted.length < 5) return null;
  const at = (q: number) => sorted[Math.round((sorted.length - 1) * q)]!;
  return { min: roundThousand(at(0.25)), max: roundThousand(at(0.75)) };
}

const NOT_MILKING = ['HEIFER', 'CALF', 'FATTENING', 'BREEDING_BULL'];
/** A male or a not-yet-milking animal has no milk to hold back; when unsure, the date is asked for. */
export const needsMilkWithdrawal = (animal: { sex: string; stage: string | null }): boolean =>
  animal.sex !== 'MALE' && !NOT_MILKING.includes(animal.stage ?? '');

const SMALL = ['GOAT', 'SHEEP'];
const LARGE = ['COW', 'BUFFALO'];
/** Which species may be sold under an ANIMAL category. An unknown category code takes any livestock species. */
export function speciesFitsCategory(categoryCode: string, speciesCode: string): boolean {
  if (categoryCode === 'GOAT') return SMALL.includes(speciesCode);
  if (categoryCode === 'CATTLE') return LARGE.includes(speciesCode);
  return SMALL.includes(speciesCode) || LARGE.includes(speciesCode);
}

/** Only a change a buyer would read or see needs a new approval; price and bargaining do not. */
export const needsNewApproval = (changed: string[]): boolean =>
  changed.some((field) => !['priceBdt', 'priceBasis', 'negotiable'].includes(field));

/** Shown to buyers: whole kilometres, at least 1, so nobody can be located by asking twice. */
export const publicDistance = (km: number | null): number | null => (km == null ? null : Math.max(1, Math.round(km)));

export const eligibleAnimal = (
  animal: { ownerId: string; status: string; deletedAt: Date | null; stage: string | null },
  ownerId: string,
): boolean =>
  animal.ownerId === ownerId &&
  animal.status === 'ACTIVE' &&
  !animal.deletedAt &&
  animal.stage !== 'SICK_ISOLATED';
export const withinLimit = (count: number, limit: number): boolean => count < limit;
// ponytail: geographic sorting ceiling; replace with PostGIS only when scale requires it.
export const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }): number => {
  const r = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
};
