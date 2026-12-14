/**
 * Brand priority ("sponsor") ranking for deworming products (pure).
 *
 *  - Ranking only reorders products that are ALREADY eligible (verified, active, registered for target + group,
 *    pregnancy/lactation-safe). It can never make an ineligible product appear, and it never swaps one active
 *    ingredient for another: a list is per (active ingredient(s), dosage form, species family).
 *  - Order: ranked products first (rank 1, 2, 3 ...), then everything else alphabetically by brand.
 *  - "Not available in the local shop" is handled by `excludeProductIds`: the next rank simply moves up.
 */

export const SPECIES_FAMILY_BN: Record<string, string> = {
  CATTLE: 'গরু/মহিষ',
  SMALL_RUMINANT: 'ছাগল/ভেড়া',
  POULTRY: 'পোল্ট্রি',
  PET: 'কুকুর/বিড়াল',
  HORSE: 'ঘোড়া',
};

const FAMILY_BY_SPECIES: Record<string, string> = {
  CATTLE: 'CATTLE', COW: 'CATTLE', BUFFALO: 'CATTLE',
  GOAT: 'SMALL_RUMINANT', SHEEP: 'SMALL_RUMINANT',
  CHICKEN: 'POULTRY', DUCK: 'POULTRY', TURKEY: 'POULTRY', QUAIL: 'POULTRY', GOOSE: 'POULTRY', PIGEON: 'POULTRY', POULTRY: 'POULTRY',
  DOG: 'PET', CAT: 'PET',
  HORSE: 'HORSE',
};
export const speciesFamilyOf = (speciesCode: string | null | undefined): string => {
  const c = (speciesCode ?? '').trim().toUpperCase();
  return FAMILY_BY_SPECIES[c] ?? (c || 'OTHER');
};

const SALT_WORDS = new Set(['hcl', 'hydrochloride', 'bp', 'usp', 'inn']);
/** "Triclabendazole + Levamisole HCl" and "Levamisole & Triclabendazole" -> "levamisole+triclabendazole". */
export function genericKeyOf(genericNameEn: string): string {
  const parts = genericNameEn
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s*(?:\+|&|,|\band\b)\s*/i)
    .map((p) => p.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !SALT_WORDS.has(w)).join(' '))
    .filter(Boolean);
  return [...new Set(parts)].sort().join('+');
}

export interface SponsorEntryRow { productId: string; rank: number; isActive: boolean }
export interface SponsorListRow {
  genericKey: string;
  dosageForm: string;
  speciesFamily: string;
  isActive: boolean;
  effectiveFromKey: string | null;
  effectiveUntilKey: string | null;
  entries: SponsorEntryRow[];
}

export const listIsCurrent = (l: Pick<SponsorListRow, 'isActive' | 'effectiveFromKey' | 'effectiveUntilKey'>, todayKey: string): boolean =>
  l.isActive && (!l.effectiveFromKey || l.effectiveFromKey <= todayKey) && (!l.effectiveUntilKey || l.effectiveUntilKey >= todayKey);

export interface RankableProduct { id: string; brandNameEn: string; genericNameEn: string; dosageForm: string | null }
export interface RankContext { speciesFamily: string; todayKey: string; excludeProductIds?: readonly string[] }

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function rankProducts<T extends RankableProduct>(products: readonly T[], lists: readonly SponsorListRow[], ctx: RankContext): T[] {
  const excluded = new Set(ctx.excludeProductIds ?? []);
  const live = new Map<string, SponsorListRow>();
  for (const l of lists) if (l.speciesFamily === ctx.speciesFamily && listIsCurrent(l, ctx.todayKey)) live.set(`${l.genericKey}|${l.dosageForm}`, l);

  const scored = products
    .filter((p) => !excluded.has(p.id))
    .map((p) => {
      const key = genericKeyOf(p.genericNameEn);
      const list = p.dosageForm ? live.get(`${key}|${p.dosageForm}`) : undefined;
      const entry = list?.entries.find((e) => e.productId === p.id && e.isActive);
      return { p, key, rank: entry ? entry.rank : null };
    });

  return scored
    .sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank || byText(a.key, b.key) || byText(a.p.brandNameEn.toLowerCase(), b.p.brandNameEn.toLowerCase()) || byText(a.p.id, b.p.id);
      if (a.rank !== null) return -1;
      if (b.rank !== null) return 1;
      return byText(a.p.brandNameEn.toLowerCase(), b.p.brandNameEn.toLowerCase()) || byText(a.p.id, b.p.id);
    })
    .map((x) => x.p);
}

const isKey = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export interface SponsorListInput {
  genericKey: string;
  dosageForm: string;
  speciesFamily: string;
  productIds: string[];
  effectiveFromKey?: string | null;
  effectiveUntilKey?: string | null;
}
/** Returns a Bengali error message, or null when the list is acceptable. Order of productIds = rank 1, 2, 3 ... */
export function validateSponsorListInput(i: SponsorListInput): string | null {
  if (!i.genericKey.trim()) return 'জেনেরিক বাছুন।';
  if (!i.dosageForm.trim()) return 'ডোজ ফর্ম বাছুন।';
  if (!i.speciesFamily.trim()) return 'প্রজাতি বাছুন।';
  if (i.productIds.length < 1) return 'অন্তত একটি ব্র্যান্ড দিন।';
  if (i.productIds.length > 20) return 'এক তালিকায় সর্বোচ্চ ২০টি ব্র্যান্ড।';
  if (new Set(i.productIds).size !== i.productIds.length) return 'একই ব্র্যান্ড দুইবার দেওয়া যাবে না।';
  if (i.effectiveFromKey && !isKey(i.effectiveFromKey)) return 'শুরুর তারিখ সঠিক নয়।';
  if (i.effectiveUntilKey && !isKey(i.effectiveUntilKey)) return 'শেষ তারিখ সঠিক নয়।';
  if (i.effectiveFromKey && i.effectiveUntilKey && i.effectiveUntilKey < i.effectiveFromKey) return 'শেষ তারিখ শুরুর আগে হতে পারে না।';
  return null;
}
