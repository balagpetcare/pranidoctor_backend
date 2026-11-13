/**
 * VaccinationSubject adapter (pure).
 *
 * The codebase has three subject shapes — AnimalProfile, Livestock, Flock. The vaccination engine
 * reads only this one normalized shape so it never depends on the older animal tables.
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

export type SubjectKind = 'ANIMAL_PROFILE' | 'LIVESTOCK' | 'FLOCK';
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
  issues: SubjectIssue[];
}

export interface AnimalProfileInput {
  id: string;
  customerId: string;
  animalType: string | null;
  gender: string | null;
  sex: string | null;
  dateOfBirth: Date | null;
  pregnancyStatus: string | null;
}

export interface LivestockInput {
  id: string;
  customerId: string;
  species: string;
  gender: string | null;
  purpose: string | null;
  dateOfBirth: Date | null;
  purchaseDate: Date | null;
  pregnancyStatus: string | null;
}

export interface FlockInput {
  id: string;
  customerId: string;
  groupCode: string;
  speciesCode: string;
  placementDate: Date;
  ageAtPlacementDays: number;
}

const LIVESTOCK_SPECIES_TO_CODE: Record<string, string> = {
  COW: 'CATTLE',
  BUFFALO: 'BUFFALO',
  GOAT: 'GOAT',
  SHEEP: 'SHEEP',
  CHICKEN: 'CHICKEN',
  DUCK: 'DUCK',
  PIGEON: 'PIGEON',
  HORSE: 'HORSE',
};

const ANIMAL_TYPE_TO_CODE: Record<string, string> = {
  CATTLE: 'CATTLE',
  GOAT: 'GOAT',
  DOG: 'DOG',
  CAT: 'CAT',
};

const SEX_WORDS: Record<string, SubjectSex> = {
  male: 'MALE',
  m: 'MALE',
  'পুরুষ': 'MALE',
  female: 'FEMALE',
  f: 'FEMALE',
  'স্ত্রী': 'FEMALE',
  'মহিলা': 'FEMALE',
};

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

export function fromAnimalProfile(a: AnimalProfileInput, now: Date = new Date()): VaccinationSubject {
  const speciesCode = a.animalType ? (ANIMAL_TYPE_TO_CODE[a.animalType] ?? null) : null;
  const issues: SubjectIssue[] = [];
  let resolution: Resolution;
  if (a.animalType === 'POULTRY') {
    resolution = { groupCode: null, groupResolution: 'NEEDS_SELECTION' };
  } else {
    if (!speciesCode) issues.push('SPECIES_UNSUPPORTED');
    // AnimalProfile has no production purpose → cattle always needs an explicit group.
    resolution = resolveIndividualGroup(speciesCode, null);
  }
  const age = ageFromDob(a.dateOfBirth ? keyFromInstant(a.dateOfBirth) : null, todayKey(now));
  return {
    kind: 'ANIMAL_PROFILE',
    id: a.id,
    customerId: a.customerId,
    unit: 'ANIMAL',
    speciesCode,
    ...resolution,
    sex: normalizeSex(a.gender, a.sex),
    reproductiveState: normalizeReproductive(a.pregnancyStatus),
    lactationState: 'UNKNOWN',
    ageDays: age.ageDays,
    ageSource: age.ageDays === null ? 'UNKNOWN' : 'DATE_OF_BIRTH',
    birthKey: age.birthKey,
    trackingStartKey: null,
    issues: [...issues, ...age.issues],
  };
}

export function fromLivestock(l: LivestockInput, now: Date = new Date()): VaccinationSubject {
  const speciesCode = LIVESTOCK_SPECIES_TO_CODE[l.species] ?? null;
  const issues: SubjectIssue[] = [];
  if (!speciesCode) issues.push('SPECIES_UNSUPPORTED');
  const age = ageFromDob(l.dateOfBirth ? keyFromDbDate(l.dateOfBirth) : null, todayKey(now));
  return {
    kind: 'LIVESTOCK',
    id: l.id,
    customerId: l.customerId,
    unit: 'ANIMAL',
    speciesCode,
    ...resolveIndividualGroup(speciesCode, l.purpose),
    sex: normalizeSex(l.gender),
    reproductiveState: normalizeReproductive(l.pregnancyStatus),
    lactationState: 'UNKNOWN',
    ageDays: age.ageDays,
    ageSource: age.ageDays === null ? 'UNKNOWN' : 'DATE_OF_BIRTH',
    birthKey: age.birthKey,
    trackingStartKey: l.purchaseDate ? keyFromDbDate(l.purchaseDate) : null,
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
