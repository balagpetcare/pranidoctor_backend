/**
 * VaccinationSubject adapter (pure).
 *
 * The codebase has two subject shapes — Animal (the unified registry) and Flock. The vaccination engine
 * reads only this one normalized shape so it never depends on the table layout.
 *
 * Safety rules:
 *  - Never guess a group. Ambiguous input → NEEDS_SELECTION (owner/vet picks), not a silent default.
 *  - CATTLE_QURBANI is never auto-assigned (it is an explicit annual program).
 *  - Unknown sex / pregnancy stays UNKNOWN; it is never read as "no".
 *  - Species without a configured group → SCHEDULE_UNAVAILABLE (no fabricated schedule).
 */
import {
  computeFlockTiming,
  diffDays,
  keyFromDbDate,
  keyFromInstant,
  todayKey,
  type DateKey,
} from './flock-age.rules.js';

export type SubjectKind = 'ANIMAL' | 'FLOCK';
export type SubjectUnit = 'ANIMAL' | 'FLOCK';
export type GroupResolution = 'RESOLVED' | 'NEEDS_SELECTION' | 'SCHEDULE_UNAVAILABLE';
export type SubjectSex = 'MALE' | 'FEMALE' | 'UNKNOWN';
export type ReproductiveState = 'PREGNANT' | 'NOT_PREGNANT' | 'NOT_APPLICABLE' | 'UNKNOWN';
export type LactationState = 'LACTATING' | 'NOT_LACTATING' | 'NOT_APPLICABLE' | 'UNKNOWN';
export type AgeSource = 'DATE_OF_BIRTH' | 'FLOCK_PLACEMENT' | 'UNKNOWN';

export type SubjectIssue = 'DOB_IN_FUTURE' | 'DOB_MISSING' | 'SPECIES_UNSUPPORTED' | 'PLACEMENT_AFTER_TODAY';

export interface VaccinationSubject {
  kind: SubjectKind;
  id: string;
  customerId: string;
  unit: SubjectUnit;
  speciesCode: string | null;
  groupCode: string | null;
  groupResolution: GroupResolution;
  sex: SubjectSex;
  reproductiveState: ReproductiveState;
  /** Owner-declared for females; NOT_APPLICABLE for males and flocks; UNKNOWN until answered (never read as "no"). */
  lactationState: LactationState;
  /** Whole calendar days (Asia/Dhaka). null = unknown, never 0. */
  ageDays: number | null;
  ageSource: AgeSource;
  /** Birth / hatch day (calendar key) when known; lets the engine project dates. null = unknown. */
  birthKey: DateKey | null;
  /** Day from which history can be tracked on the platform (purchase / placement), if known. */
  trackingStartKey: DateKey | null;
  /** Estimated conception day while pregnant (from the owner's "which month" answer); null = unknown. */
  conceptionKey?: DateKey | null;
  issues: SubjectIssue[];
}

export interface AnimalInput {
  id: string;
  /** Owner (CustomerProfile id). */
  customerId: string;
  /** AnimalSpecies.code from the catalog (COW, BUFFALO, GOAT, SHEEP, DOG, CAT, ...). */
  speciesCode: string;
  /** Sub type of the farm the animal lives in (e.g. CATTLE_DAIRY); null for pets. Decides the cattle group. */
  farmSubType: string | null;
  sex: string | null;
  dateOfBirth: Date | null;
  /** Registration day: history can be tracked on the platform from here. */
  createdAt: Date;
}

export interface FlockInput {
  id: string;
  customerId: string;
  groupCode: string;
  speciesCode: string;
  placementDate: Date;
  ageAtPlacementDays: number;
}

/** Catalog species code → engine species code. Species not listed have no schedule (SPECIES_UNSUPPORTED). */
const SPECIES_TO_ENGINE_CODE: Record<string, string> = {
  COW: 'CATTLE',
  BUFFALO: 'BUFFALO',
  GOAT: 'GOAT',
  SHEEP: 'SHEEP',
  DOG: 'DOG',
  CAT: 'CAT',
};

/** Cattle production purpose comes from the farm sub type the owner chose (dairy or fattening). */
export function purposeFromFarmSubType(farmSubType: string | null): 'DAIRY' | 'MEAT' | null {
  const t = (farmSubType ?? '').toUpperCase();
  if (t.includes('DAIRY')) return 'DAIRY';
  if (t.includes('FATTEN') || t.includes('BEEF') || t.includes('MEAT')) return 'MEAT';
  return null;
}

const SEX_WORDS: Record<string, SubjectSex> = {
  male: 'MALE',
  m: 'MALE',
  'পুরুষ': 'MALE',
  female: 'FEMALE',
  f: 'FEMALE',
  'স্ত্রী': 'FEMALE',
  'মহিলা': 'FEMALE',
};

/** An animal younger than this cannot be pregnant or lactating, so those questions are never asked. */
export const MIN_BREEDING_AGE_DAYS = 240;

/** Pregnancy and milking questions apply only to a female (or unrecorded sex) animal old enough to breed. */
export function asksReproductiveQuestions(subject: Pick<VaccinationSubject, 'unit' | 'sex' | 'ageDays'>): boolean {
  return subject.unit === 'ANIMAL' && subject.sex !== 'MALE' && (subject.ageDays === null || subject.ageDays >= MIN_BREEDING_AGE_DAYS);
}

export function normalizeSex(...values: Array<string | null | undefined>): SubjectSex {
  for (const v of values) {
    if (!v) continue;
    const upper = v.trim().toUpperCase();
    if (upper === 'MALE') return 'MALE';
    if (upper === 'FEMALE') return 'FEMALE';
    const word = SEX_WORDS[v.trim().toLowerCase()] ?? SEX_WORDS[v.trim()];
    if (word) return word;
  }
  return 'UNKNOWN';
}

export function normalizeReproductive(value: string | null | undefined): ReproductiveState {
  switch (value) {
    case 'PREGNANT':
    case 'NOT_PREGNANT':
    case 'NOT_APPLICABLE':
      return value;
    default:
      return 'UNKNOWN';
  }
}

type Resolution = { groupCode: string | null; groupResolution: GroupResolution };

/** Group for an individually tracked animal. Poultry/ducks belong to flocks → choose a flock group. */
export function resolveIndividualGroup(speciesCode: string | null, purpose: string | null): Resolution {
  switch (speciesCode) {
    case 'CATTLE':
      if (purpose === 'DAIRY') return { groupCode: 'CATTLE_DAIRY', groupResolution: 'RESOLVED' };
      if (purpose === 'MEAT') return { groupCode: 'CATTLE_BEEF_FATTENING', groupResolution: 'RESOLVED' };
      return { groupCode: null, groupResolution: 'NEEDS_SELECTION' };
    case 'GOAT':
      return { groupCode: 'GOAT', groupResolution: 'RESOLVED' };
    case 'SHEEP':
      return { groupCode: 'SHEEP', groupResolution: 'RESOLVED' };
    case 'DOG':
      return { groupCode: 'DOG', groupResolution: 'RESOLVED' };
    case 'CAT':
      return { groupCode: 'CAT', groupResolution: 'RESOLVED' };
    case 'CHICKEN':
    case 'DUCK':
      return { groupCode: null, groupResolution: 'NEEDS_SELECTION' };
    default:
      return { groupCode: null, groupResolution: 'SCHEDULE_UNAVAILABLE' };
  }
}

function ageFromDob(dobKey: DateKey | null, today: DateKey): { ageDays: number | null; birthKey: DateKey | null; issues: SubjectIssue[] } {
  if (!dobKey) return { ageDays: null, birthKey: null, issues: ['DOB_MISSING'] };
  const d = diffDays(dobKey, today);
  if (d === null) return { ageDays: null, birthKey: null, issues: ['DOB_MISSING'] };
  if (d < 0) return { ageDays: null, birthKey: null, issues: ['DOB_IN_FUTURE'] };
  return { ageDays: d, birthKey: dobKey, issues: [] };
}

export function fromAnimal(a: AnimalInput, now: Date = new Date()): VaccinationSubject {
  const speciesCode = SPECIES_TO_ENGINE_CODE[a.speciesCode] ?? null;
  const issues: SubjectIssue[] = [];
  if (!speciesCode) issues.push('SPECIES_UNSUPPORTED');
  const age = ageFromDob(a.dateOfBirth ? keyFromDbDate(a.dateOfBirth) : null, todayKey(now));
  return {
    kind: 'ANIMAL',
    id: a.id,
    customerId: a.customerId,
    unit: 'ANIMAL',
    speciesCode,
    ...resolveIndividualGroup(speciesCode, purposeFromFarmSubType(a.farmSubType)),
    sex: normalizeSex(a.sex),
    // The registry does not store pregnancy; unknown is never read as "no".
    reproductiveState: 'UNKNOWN',
    lactationState: 'UNKNOWN',
    ageDays: age.ageDays,
    ageSource: age.ageDays === null ? 'UNKNOWN' : 'DATE_OF_BIRTH',
    birthKey: age.birthKey,
    trackingStartKey: keyFromInstant(a.createdAt),
    issues: [...issues, ...age.issues],
  };
}

export function fromFlock(f: FlockInput, now: Date = new Date()): VaccinationSubject {
  const placementKey = keyFromDbDate(f.placementDate);
  const timing = computeFlockTiming(
    { placementKey, ageAtPlacementDays: f.ageAtPlacementDays },
    todayKey(now),
  );
  return {
    kind: 'FLOCK',
    id: f.id,
    customerId: f.customerId,
    unit: 'FLOCK',
    speciesCode: f.speciesCode,
    groupCode: f.groupCode,
    groupResolution: 'RESOLVED',
    // A flock is mixed-sex (or sex-irrelevant to its schedule); rules decide, never the adapter.
    sex: 'UNKNOWN',
    reproductiveState: 'NOT_APPLICABLE',
    lactationState: 'NOT_APPLICABLE',
    ageDays: timing?.ageDays ?? null,
    ageSource: timing ? 'FLOCK_PLACEMENT' : 'UNKNOWN',
    birthKey: timing?.hatchKey ?? null,
    trackingStartKey: placementKey,
    issues: timing ? [] : ['PLACEMENT_AFTER_TODAY'],
  };
}
