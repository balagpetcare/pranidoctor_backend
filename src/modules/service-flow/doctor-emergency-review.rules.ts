import { competencyKeys } from './policy.rules.js';
import { BIRD_SPECIES, BIRD_SPECIES_CODES, isBirdSpecies } from './bird-species.catalog.js';

export const EMERGENCY_SCOPES = [
  'cattle_goat', 'poultry_duck', 'cat', 'dog', 'rabbit', 'bird', 'reptile', 'other_pet',
] as const;
export type EmergencyScope = (typeof EMERGENCY_SCOPES)[number];
export const ALL_EMERGENCY_SCOPES = [...EMERGENCY_SCOPES, ...BIRD_SPECIES_CODES] as const;
export const DEFAULT_EMERGENCY_MINIMUM = 6;
export const emergencyScopeOptions = [
  { key: 'cattle_goat', labelBn: 'গরু ও ছাগল', labelEn: 'Cattle and goats' },
  { key: 'poultry_duck', labelBn: 'হাঁস ও মুরগি', labelEn: 'Poultry and ducks' },
  { key: 'cat', labelBn: 'বিড়াল', labelEn: 'Cat' },
  { key: 'dog', labelBn: 'কুকুর', labelEn: 'Dog' },
  { key: 'rabbit', labelBn: 'খরগোশ', labelEn: 'Rabbit' },
  { key: 'bird', labelBn: 'পোষা পাখি', labelEn: 'Pet bird' },
  { key: 'reptile', labelBn: 'সরীসৃপ', labelEn: 'Reptile' },
  { key: 'other_pet', labelBn: 'অন্যান্য পোষা প্রাণী', labelEn: 'Other pets' },
  ...BIRD_SPECIES.map(([key, labelBn, labelEn]) => ({ key, labelBn, labelEn })),
] as const;

export function validEmergencyScopes(values: readonly string[]): string[] {
  return ALL_EMERGENCY_SCOPES.filter(s => values.includes(s));
}

/** The existing minimum counts practice groups. Named birds share one group. */
export function emergencyScopeCount(scopes: readonly string[]): number {
  return new Set(scopes.map(s => isBirdSpecies(s) ? 'bird' : s)).size;
}

export function emergencyCoverage(
  practiceScopes: readonly string[],
  review: { status: string; approvedScopes: readonly string[] } | null | undefined,
  minimum: number,
  species?: string,
) {
  const scopes = review?.status === 'APPROVED'
    ? validEmergencyScopes(review.approvedScopes.filter(s => practiceScopes.includes(s))) : [];
  const requestedScope = species ? competencyKeys(species).at(-1) : undefined;
  const count = emergencyScopeCount(scopes);
  const eligible = count >= minimum &&
    (!species || (!!requestedScope && scopes.includes(requestedScope)));
  return { scopes, count, total: EMERGENCY_SCOPES.length, minimum, eligible };
}
