import { competencyKeys } from './policy.rules.js';

export const EMERGENCY_SCOPES = [
  'cattle_goat', 'poultry_duck', 'cat', 'dog', 'rabbit', 'bird', 'reptile', 'other_pet',
] as const;
export type EmergencyScope = (typeof EMERGENCY_SCOPES)[number];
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
] as const;

export function validEmergencyScopes(values: readonly string[]): string[] {
  return EMERGENCY_SCOPES.filter(s => values.includes(s));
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
  const eligible = scopes.length >= minimum &&
    (!species || (!!requestedScope && scopes.includes(requestedScope)));
  return { scopes, count: scopes.length, total: EMERGENCY_SCOPES.length, minimum, eligible };
}
