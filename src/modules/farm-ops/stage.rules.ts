/**
 * Animal production stage — pure rules.
 *
 * Stage says what KIND of animal this is in a farm (drives feed group, tasks, and the care coordinator's gates).
 * It is separate from the shed (where the animal lives). The system only SUGGESTS a stage from known facts; a person
 * confirms. Unknown facts give no suggestion (null), never a guess.
 */
export const STAGES = ['DAIRY_MILKING', 'DRY', 'CLOSE_UP', 'HEIFER', 'CALF', 'GROWING', 'FATTENING', 'BREEDING_BULL', 'SICK_ISOLATED'] as const;
export type Stage = (typeof STAGES)[number];
export const isStage = (v: unknown): v is Stage => typeof v === 'string' && (STAGES as readonly string[]).includes(v);

/** Management conventions (not clinical): editable product settings. */
export interface StagePolicy {
  /// Younger than this (months) = calf.
  calfMaxMonths: number;
  /// A female older than calf and younger than this, not milking = heifer.
  heiferMaxMonths: number;
  /// Milk recorded within this many days = currently milking.
  milkedWithinDays: number;
}
export const DEFAULT_STAGE_POLICY: StagePolicy = { calfMaxMonths: 6, heiferMaxMonths: 30, milkedWithinDays: 14 };

export interface StageFacts {
  sex: 'MALE' | 'FEMALE' | 'UNKNOWN';
  ageMonths: number | null;
  inFatteningBatch: boolean;
  /// Days since the last milk record; null = never recorded.
  daysSinceMilk: number | null;
  /// What the farm section is for (from its sub type). null = unknown. Never changes a milking / calf result.
  sectionPurpose?: 'FATTENING' | 'DAIRY' | null;
}

/** Age suggests a management transition only for a calf with known sex and age. */
export function ageTransition(stage: string | null, sex: StageFacts['sex'], age: number | null, inFatteningBatch: boolean, policy: StagePolicy = DEFAULT_STAGE_POLICY): Stage | null {
  if (stage !== 'CALF' || age === null || age < policy.calfMaxMonths || inFatteningBatch) return null;
  return sex === 'FEMALE' ? 'HEIFER' : sex === 'MALE' ? 'GROWING' : null;
}

export function suggestStage(f: StageFacts, p: StagePolicy = DEFAULT_STAGE_POLICY): Stage | null {
  if (f.inFatteningBatch) return 'FATTENING';
  if (f.ageMonths !== null && f.ageMonths < p.calfMaxMonths) return 'CALF';
  if (f.sex === 'FEMALE') {
    if (f.daysSinceMilk !== null && f.daysSinceMilk <= p.milkedWithinDays) return 'DAIRY_MILKING';
    if (f.sectionPurpose === 'FATTENING' && f.ageMonths !== null) return 'FATTENING';
    if (f.ageMonths !== null && f.ageMonths < p.heiferMaxMonths) return 'HEIFER';
  }
  // Not milking, past calfhood, kept in a fattening section: it is being fattened (bulls and bullocks included).
  if (f.sectionPurpose === 'FATTENING' && f.ageMonths !== null) return 'FATTENING';
  return null;
}

/**
 * Stages that make sense for an animal of this sex and age. A bull can never be milking / dry / close-up / heifer; a cow
 * cannot be a breeding bull. Unknown sex allows nothing: the farmer must say bull or cow first. Age limits only apply
 * when the age is known.
 */
export function allowedStages(sex: 'MALE' | 'FEMALE' | 'UNKNOWN', ageMonths: number | null): Stage[] {
  if (sex === 'UNKNOWN') return [];
  const out: Stage[] = [];
  const adultFemale = ageMonths === null || ageMonths >= 15;
  if (sex === 'FEMALE') {
    if (adultFemale) out.push('DAIRY_MILKING', 'CLOSE_UP', 'DRY');
    out.push('HEIFER');
  }
  if (ageMonths === null || ageMonths <= 12) out.push('CALF');
  out.push('FATTENING');
  if (sex === 'MALE' && (ageMonths === null || ageMonths >= 6)) out.push('GROWING');
  if (sex === 'MALE' && (ageMonths === null || ageMonths >= 12)) out.push('BREEDING_BULL');
  out.push('SICK_ISOLATED');
  return out;
}

/** One short sentence (Bengali) saying why this stage is suggested, so the farmer can check it at a glance. */
export function suggestionReasonBn(f: StageFacts, stage: Stage, p: StagePolicy = DEFAULT_STAGE_POLICY): string {
  const age = f.ageMonths === null ? '' : f.ageMonths < 12 ? `${f.ageMonths} মাস` : `${Math.floor(f.ageMonths / 12)} বছর${f.ageMonths % 12 ? ` ${f.ageMonths % 12} মাস` : ''}`;
  switch (stage) {
    case 'FATTENING':
      return f.inFatteningBatch ? 'ফ্যাটেনিং ব্যাচে আছে' : `ফ্যাটেনিং সেকশনের পশু${age ? `, বয়স ${age}` : ''}`;
    case 'CALF':
      return `বয়স ${age} (${p.calfMaxMonths} মাসের কম)`;
    case 'GROWING':
      return `বাড়ন্ত পুরুষ, বয়স ${age}`;
    case 'DAIRY_MILKING':
      return `সম্প্রতি দুধ রেকর্ড আছে (${f.daysSinceMilk ?? 0} দিন আগে)`;
    case 'HEIFER':
      return `মেয়ে, বয়স ${age}, দুধ দিচ্ছে না`;
    default:
      return '';
  }
}

/** Events that move an animal to a new stage (offered as a proposal, confirmed by a person). */
export const STAGE_EVENTS = ['CALVED', 'DRIED_OFF', 'CLOSE_UP_STARTED', 'WEANED_FEMALE', 'FALLEN_SICK', 'RECOVERED'] as const;
export type StageEvent = (typeof STAGE_EVENTS)[number];

export function nextStageFor(current: Stage | null, event: StageEvent, previous: Stage | null): Stage | null {
  switch (event) {
    case 'CALVED':
      return current === 'HEIFER' || current === 'CLOSE_UP' || current === 'DRY' || current === null ? 'DAIRY_MILKING' : null;
    case 'DRIED_OFF':
      return current === 'DAIRY_MILKING' ? 'DRY' : null;
    case 'CLOSE_UP_STARTED':
      return current === 'DRY' || current === 'HEIFER' ? 'CLOSE_UP' : null;
    case 'WEANED_FEMALE':
      return current === 'CALF' ? 'HEIFER' : null;
    case 'FALLEN_SICK':
      return current !== null && current !== 'SICK_ISOLATED' ? 'SICK_ISOLATED' : null;
    case 'RECOVERED':
      return current === 'SICK_ISOLATED' ? (previous ?? null) : null;
  }
}

export const STAGE_LABEL_BN: Record<Stage, string> = {
  DAIRY_MILKING: 'দুগ্ধবতী',
  DRY: 'শুকনো (দুধ বন্ধ)',
  CLOSE_UP: 'প্রসবের কাছাকাছি',
  HEIFER: 'বকনা',
  CALF: 'বাছুর',
  GROWING: 'বাড়ন্ত পুরুষ',
  FATTENING: 'ফ্যাটেনিং',
  BREEDING_BULL: 'ষাঁড় (প্রজনন)',
  SICK_ISOLATED: 'অসুস্থ/আলাদা',
};

/**
 * What the owner-set production stage tells the care coordinator.
 * Only facts the stage itself states: CLOSE_UP = pregnant, DAIRY_MILKING = lactating, SICK_ISOLATED = sick.
 * Anything else stays null (unknown) so the coordinator keeps failing closed.
 */
export function coordinatorFactsFromStage(stage: string | null | undefined): { pregnant: boolean | null; lactating: boolean | null; sick: boolean } {
  switch (stage) {
    case 'CLOSE_UP':
      return { pregnant: true, lactating: null, sick: false };
    case 'DAIRY_MILKING':
      return { pregnant: null, lactating: true, sick: false };
    case 'SICK_ISOLATED':
      return { pregnant: null, lactating: null, sick: true };
    default:
      return { pregnant: null, lactating: null, sick: false };
  }
}
