/**
 * Breeding dates for cattle — pure rules.
 *
 * Every number here is a DRAFT taken from Bangladeshi studies (sources below) and has NOT been reviewed by a
 * veterinarian. Each rule says where its number comes from; a breed with no Bangladeshi figure gets `null` for what
 * is unknown, and the app shows nothing for it instead of a guess. Dates are always worked out here, never in the app.
 */
export type RuleStatus = 'DRAFT' | 'REVIEWED';
export const BREEDING_RULES_STATUS: RuleStatus = 'DRAFT';

export interface BreedRule {
  /// Days from conception to calving. null = no figure for this breed.
  gestationDays: number | null;
  /// Observed average age at first calving (months) in Bangladeshi studies; first breeding ≈ this minus the gestation. null = none.
  firstCalvingMonths: number | null;
  source: string;
}

/** Used when a breed has no figure of its own: the middle of the indigenous breeds measured in Bangladesh (280–283 days). */
export const DEFAULT_GESTATION_DAYS = 283;
/** Pregnancy check after an insemination: Bangladeshi field practice is 60–90 days (35–40 days by some farms). */
export const PREGNANCY_CHECK_DAYS = 60;
/** Dry off this many days before the expected calving. DRAFT: no Bangladeshi source found, general dairy practice. */
export const DRY_OFF_DAYS_BEFORE_CALVING = 60;
/** "Calving soon" window shown on the farm home. */
export const CALVING_SOON_DAYS = 30;

const RULES: Record<string, BreedRule> = {
  RED_CHITTAGONG: { gestationDays: 280, firstCalvingMonths: 41, source: 'BLRI/RCC studies: gestation 279.9–282.1 days, first calving 40.9–42 months' },
  LOCAL: { gestationDays: 281, firstCalvingMonths: 39, source: 'North Bengal Grey on-farm study: gestation 281 days, first calving 1191 days' },
  // No Bangladeshi figure found for the crossbreds: gestation falls back to DEFAULT_GESTATION_DAYS, first breeding stays unknown.
  HOLSTEIN_CROSS: { gestationDays: null, firstCalvingMonths: null, source: 'no Bangladeshi figure found' },
  JERSEY_CROSS: { gestationDays: null, firstCalvingMonths: null, source: 'no Bangladeshi figure found' },
  SAHIWAL_CROSS: { gestationDays: null, firstCalvingMonths: null, source: 'no Bangladeshi figure found' },
  CROSSBRED: { gestationDays: null, firstCalvingMonths: null, source: 'no Bangladeshi figure found' },
};

export const ruleFor = (breedCode: string | null | undefined): BreedRule =>
  (breedCode ? RULES[breedCode] : undefined) ?? { gestationDays: null, firstCalvingMonths: null, source: 'breed unknown' };

const addDays = (key: string, days: number): string => {
  const d = new Date(`${key}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (from: string, to: string): number =>
  Math.round((new Date(`${to}T00:00:00.000Z`).getTime() - new Date(`${from}T00:00:00.000Z`).getTime()) / 86400_000);

export interface BreedingFacts {
  breedCode: string | null;
  ageMonths: number | null;
  pregnant: boolean | null;
  conceptionDate: string | null;
  lastInseminationDate: string | null;
  /// An animal that already calved is not a "heifer ready to breed".
  hasCalved?: boolean;
}

export interface BreedingDates {
  rulesStatus: RuleStatus;
  /// Only when a conception date was recorded; never guessed from an insemination.
  expectedCalvingDate: string | null;
  daysToCalving: number | null;
  dryOffDate: string | null;
  /// Inseminated, not confirmed pregnant yet, and the check day has come.
  pregnancyCheckDue: boolean;
  pregnancyCheckDate: string | null;
  /// null = unknown (no figure for the breed or no age).
  breedingAgeReached: boolean | null;
}

export function breedingDates(f: BreedingFacts, today: string): BreedingDates {
  const rule = ruleFor(f.breedCode);
  const gestation = rule.gestationDays ?? DEFAULT_GESTATION_DAYS;
  const expected = f.pregnant && f.conceptionDate ? addDays(f.conceptionDate, gestation) : null;
  const checkDate = f.pregnant !== true && f.lastInseminationDate ? addDays(f.lastInseminationDate, PREGNANCY_CHECK_DAYS) : null;
  const firstBreedingMonths = rule.firstCalvingMonths === null ? null : Math.round(rule.firstCalvingMonths - gestation / 30.4);
  return {
    rulesStatus: BREEDING_RULES_STATUS,
    expectedCalvingDate: expected,
    daysToCalving: expected ? daysBetween(today, expected) : null,
    dryOffDate: expected ? addDays(expected, -DRY_OFF_DAYS_BEFORE_CALVING) : null,
    pregnancyCheckDue: checkDate !== null && checkDate <= today,
    pregnancyCheckDate: checkDate,
    breedingAgeReached:
      firstBreedingMonths === null || f.ageMonths === null || f.pregnant === true || f.hasCalved
        ? null
        : f.ageMonths >= firstBreedingMonths,
  };
}
