/**
 * Deworming safety helpers (pure, no I/O): withdrawal periods and drug-class rotation.
 *
 * Nothing here knows a clinical number. Withdrawal values come from the PRODUCT record (the
 * registered label), because they differ by product, formulation and country. A missing value is
 * "unknown", never "zero".
 */
import { addDays, type DateKey } from '../vaccination/flock-age.rules.js';

export type WithdrawalIntent = 'SLAUGHTER' | 'MILK' | 'EGG';

/** number = established; 'PROHIBITED' = the label does not allow this use at all; null = unknown. */
export type WithdrawalValue = number | 'PROHIBITED' | null;

export interface ProductWithdrawal {
  meatDays: WithdrawalValue;
  /** Milk is labelled in hours. */
  milkHours: WithdrawalValue;
  eggDays: WithdrawalValue;
}

export interface TreatmentForWithdrawal {
  administeredOnKey: DateKey;
  /** null when the product is not identified → unknown. */
  withdrawal: ProductWithdrawal | null;
}

export type WithdrawalResult =
  | { status: 'CLEAR' }
  | { status: 'BLOCKED'; earliestAllowedKey: DateKey }
  | { status: 'NOT_PERMITTED' }
  | { status: 'UNKNOWN' };

function valueFor(w: ProductWithdrawal, intent: WithdrawalIntent): WithdrawalValue {
  switch (intent) {
    case 'SLAUGHTER':
      return w.meatDays;
    case 'MILK':
      return w.milkHours === null || w.milkHours === 'PROHIBITED' ? w.milkHours : Math.ceil(w.milkHours / 24);
    case 'EGG':
      return w.eggDays;
  }
}

/**
 * Can the animal be slaughtered / its milk or eggs used on `onKey`?
 * Conservative on purpose: the earliest allowed day is the treatment day + withdrawal (rounded up
 * to whole days) + 1, so a label saying "N days" is never cut fine.
 * Any treatment whose product is unknown, or whose value is unknown → UNKNOWN (not safe to assume).
 * Any PROHIBITED → NOT_PERMITTED.
 */
export function checkWithdrawal(treatments: TreatmentForWithdrawal[], intent: WithdrawalIntent, onKey: DateKey): WithdrawalResult {
  let latest: DateKey | null = null;
  let unknown = false;
  for (const t of treatments) {
    if (!t.withdrawal) {
      unknown = true;
      continue;
    }
    const v = valueFor(t.withdrawal, intent);
    if (v === 'PROHIBITED') return { status: 'NOT_PERMITTED' };
    if (v === null) {
      unknown = true;
      continue;
    }
    const earliest = addDays(t.administeredOnKey, v + 1);
    if (!earliest) {
      unknown = true;
      continue;
    }
    if (latest === null || earliest > latest) latest = earliest;
  }
  if (unknown) return { status: 'UNKNOWN' };
  if (latest !== null && onKey < latest) return { status: 'BLOCKED', earliestAllowedKey: latest };
  return { status: 'CLEAR' };
}

export interface RotationEvent {
  administeredOnKey: DateKey;
  drugClassCode: string | null;
}

/**
 * Drug-class rotation: from the classes that are valid for this use, drop the class used most
 * recently when another choice exists. If the last class is unknown, nothing is dropped (and the
 * caller should say the history is incomplete). Returns the allowed order unchanged otherwise.
 */
export function suggestDrugClasses(history: RotationEvent[], candidateClasses: string[]): { classes: string[]; avoidedClass: string | null } {
  const dated = history.filter((h) => h.drugClassCode !== null).sort((a, b) => (a.administeredOnKey < b.administeredOnKey ? -1 : a.administeredOnKey > b.administeredOnKey ? 1 : 0));
  const lastEvent = history.length > 0 ? [...history].sort((a, b) => (a.administeredOnKey < b.administeredOnKey ? -1 : a.administeredOnKey > b.administeredOnKey ? 1 : 0))[history.length - 1] : undefined;
  // If the most recent treatment has no recorded class, we cannot know what to avoid.
  if (!lastEvent || lastEvent.drugClassCode === null) return { classes: [...candidateClasses], avoidedClass: null };
  const lastClass = dated[dated.length - 1]?.drugClassCode ?? null;
  if (lastClass === null) return { classes: [...candidateClasses], avoidedClass: null };
  const others = candidateClasses.filter((c) => c !== lastClass);
  if (others.length === 0 || others.length === candidateClasses.length) return { classes: [...candidateClasses], avoidedClass: null };
  return { classes: others, avoidedClass: lastClass };
}
