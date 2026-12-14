/**
 * New animal: deworming first, vaccination after it (pure, no I/O). The day counts come from the admin panel.
 *
 *  - the first dewormer is offered `dewormWaitDays` after registration (not on day one);
 *  - vaccination starts `vaccineGapDays` after the dewormer was given; until the dewormer is on record the vaccine tasks wait
 *    (at most `maxHoldDays` after registration, so an animal is never held for ever);
 *  - applies only to animals registered within the last `newWindowDays`.
 *
 * Nothing is deleted: tasks are only held back from the owner's view and come back by themselves.
 */
import { addDays, diffDays, type DateKey } from '../vaccination/flock-age.rules.js';

export interface NewAnimalPolicy {
  enabled: boolean;
  /** Days after registration before the first dewormer is shown. */
  dewormWaitDays: number;
  /** Days between the dewormer being given and the first vaccine being shown. */
  vaccineGapDays: number;
  /** Longest the vaccines wait for an unrecorded dewormer (days after registration). */
  maxHoldDays: number;
  /** An animal counts as "new" for this many days after registration. */
  newWindowDays: number;
}

export const DEFAULT_NEW_ANIMAL_POLICY: NewAnimalPolicy = { enabled: true, dewormWaitDays: 3, vaccineGapDays: 4, maxHoldDays: 14, newWindowDays: 30 };

const LIMITS = { dewormWaitDays: [0, 14], vaccineGapDays: [0, 30], maxHoldDays: [0, 60], newWindowDays: [1, 120] } as const;
export const NEW_ANIMAL_POLICY_LIMITS = LIMITS;

/** Problems (Bengali) with a proposed policy; empty = valid. */
export function validateNewAnimalPolicy(p: NewAnimalPolicy): string[] {
  const out: string[] = [];
  const label: Record<keyof typeof LIMITS, string> = { dewormWaitDays: 'কৃমিনাশকের আগে অপেক্ষা', vaccineGapDays: 'কৃমিনাশকের পর টিকার ব্যবধান', maxHoldDays: 'টিকা আটকে রাখার সর্বোচ্চ দিন', newWindowDays: 'নতুন প্রাণী ধরার সময়কাল' };
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const [lo, hi] = LIMITS[k];
    const v = p[k];
    if (!Number.isInteger(v) || v < lo || v > hi) out.push(`${label[k]}: ${lo}–${hi} দিনের মধ্যে পূর্ণসংখ্যা দিন।`);
  }
  if (p.maxHoldDays < p.dewormWaitDays) out.push('টিকা আটকে রাখার সর্বোচ্চ দিন কৃমিনাশকের আগের অপেক্ষার চেয়ে কম হতে পারে না।');
  return out;
}

/** Reads a saved value; anything missing or invalid falls back to the default for that field. */
export function normalizeNewAnimalPolicy(raw: unknown): NewAnimalPolicy {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pick = (k: keyof typeof LIMITS): number => {
    const v = r[k];
    const [lo, hi] = LIMITS[k];
    return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : DEFAULT_NEW_ANIMAL_POLICY[k];
  };
  const p: NewAnimalPolicy = { enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_NEW_ANIMAL_POLICY.enabled, dewormWaitDays: pick('dewormWaitDays'), vaccineGapDays: pick('vaccineGapDays'), maxHoldDays: pick('maxHoldDays'), newWindowDays: pick('newWindowDays') };
  return validateNewAnimalPolicy(p).length === 0 ? p : DEFAULT_NEW_ANIMAL_POLICY;
}

export type NewAnimalNoticeCode = 'WAIT_DEWORM' | 'DEWORM_FIRST' | 'WAIT_VACCINE';
export interface NewAnimalNotice {
  code: NewAnimalNoticeCode;
  titleBn: string;
  bodyBn: string;
  /** The day the held work starts (null = when the dewormer is given). */
  untilKey: DateKey | null;
}

interface HoldableTask {
  kind: string;
  state: string;
}

export interface ApplyInput<T extends HoldableTask> {
  tasks: T[];
  today: DateKey;
  registeredKey: DateKey;
  /** Days on which any dewormer is on record (not rejected). */
  dewormGivenKeys: DateKey[];
  /** false when the species has no deworming schedule — then vaccination is not held for it. */
  dewormApplicable: boolean;
  policy: NewAnimalPolicy;
}

export function applyNewAnimalPolicy<T extends HoldableTask>(i: ApplyInput<T>): { tasks: T[]; notice: NewAnimalNotice | null } {
  const { policy: p, today } = i;
  const since = diffDays(i.registeredKey, today);
  if (!p.enabled || since === null || since < 0 || since > p.newWindowDays || !i.dewormApplicable) return { tasks: i.tasks, notice: null };

  const lastDeworm = [...i.dewormGivenKeys].sort().at(-1) ?? null;
  const earliestDeworm = addDays(i.registeredKey, p.dewormWaitDays);
  const isOpen = (t: T): boolean => t.state !== 'DONE';
  const vaccineOpen = i.tasks.filter((t) => t.kind === 'VACCINE' && isOpen(t)).length;

  if (lastDeworm === null) {
    if (earliestDeworm !== null && today < earliestDeworm) {
      return {
        tasks: i.tasks.filter((t) => !((t.kind === 'DEWORM' || t.kind === 'VACCINE') && isOpen(t))),
        notice: { code: 'WAIT_DEWORM', titleBn: 'নতুন প্রাণী — একটু অপেক্ষা করুন', bodyBn: `কৃমিনাশক ${earliestDeworm} থেকে দেওয়া যাবে। কৃমিনাশক দেওয়ার ${p.vaccineGapDays} দিন পরে টিকার কাজ শুরু হবে।`, untilKey: earliestDeworm },
      };
    }
    if (since < p.maxHoldDays && vaccineOpen > 0) {
      return {
        tasks: i.tasks.filter((t) => !(t.kind === 'VACCINE' && isOpen(t))),
        notice: { code: 'DEWORM_FIRST', titleBn: 'আগে কৃমিনাশক দিন', bodyBn: `কৃমিনাশক দেওয়ার ${p.vaccineGapDays} দিন পরে টিকার কাজ শুরু হবে।`, untilKey: null },
      };
    }
    return { tasks: i.tasks, notice: null };
  }

  const floor = addDays(lastDeworm, p.vaccineGapDays);
  if (floor !== null && today < floor && vaccineOpen > 0) {
    return {
      tasks: i.tasks.filter((t) => !(t.kind === 'VACCINE' && isOpen(t))),
      notice: { code: 'WAIT_VACCINE', titleBn: 'টিকার জন্য অপেক্ষা', bodyBn: `কৃমিনাশক দেওয়া হয়েছে। টিকার কাজ ${floor} থেকে শুরু হবে।`, untilKey: floor },
    };
  }
  return { tasks: i.tasks, notice: null };
}
