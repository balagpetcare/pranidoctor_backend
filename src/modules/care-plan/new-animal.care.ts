/**
 * New-animal care timeline, shaped for the app (pure, no I/O).
 *
 * The app never works out dates or waits itself: this builder turns the admin
 * policy plus the animal's registration and deworming records into the five
 * steps the "নতুন প্রাণীর যত্ন" screen shows. Step text lives in the app; the
 * codes and the dates live here.
 *
 * The five steps are: register → wait before the dewormer → dewormer → wait
 * after the dewormer → vaccination. Vaccination also unlocks by itself after
 * `maxHoldDays` so an animal is never held for ever.
 */
import { addDays, diffDays, todayKey, type DateKey } from '../vaccination/flock-age.rules.js';

import type { NewAnimalPolicy } from './new-animal.rules.js';

export type CareStepCode = 'REGISTER' | 'WAIT_DEWORM' | 'DEWORM' | 'WAIT_VACCINE' | 'VACCINE';
export type CareStepState = 'DONE' | 'WAIT' | 'DUE' | 'BLOCKED';

export interface NewAnimalCareStep {
  code: CareStepCode;
  state: CareStepState;
  /** First day this step can be acted on (null when it depends on an earlier record). */
  fromKey: DateKey | null;
  /** Day the step landed on, when it is already behind us. */
  doneKey: DateKey | null;
}

export interface NewAnimalCareTimeline {
  registrationKey: DateKey | null;
  lastDewormKey: DateKey | null;
  dewormEarliestKey: DateKey | null;
  vaccineEarliestKey: DateKey | null;
  steps: NewAnimalCareStep[];
}

export interface NewAnimalCareInput {
  today: DateKey;
  /** Day the animal joined the farm (registration). */
  registrationKey: DateKey | null;
  /** Day the last (non-rejected) dewormer was given, or null. */
  lastDewormKey: DateKey | null;
  policy: NewAnimalPolicy;
}

export function buildNewAnimalCareTimeline(i: NewAnimalCareInput): NewAnimalCareTimeline {
  const { today, registrationKey, lastDewormKey, policy } = i;
  const registered = registrationKey;
  const dewormEarliest = registered === null ? null : addDays(registered, policy.dewormWaitDays);
  const vaccineFromDeworm = lastDewormKey === null ? null : addDays(lastDewormKey, policy.vaccineGapDays);
  const holdRelease = registered === null ? null : addDays(registered, policy.maxHoldDays);
  const vaccineEarliest = vaccineFromDeworm ?? holdRelease;

  const done = (code: CareStepCode, doneKey: DateKey | null): NewAnimalCareStep => ({ code, state: 'DONE', fromKey: doneKey, doneKey });

  if (!policy.enabled || registered === null) {
    return {
      registrationKey: registered,
      lastDewormKey,
      dewormEarliestKey: dewormEarliest,
      vaccineEarliestKey: vaccineEarliest,
      steps: [
        { code: 'REGISTER', state: registered === null ? 'WAIT' : 'DONE', fromKey: registered, doneKey: registered },
        { code: 'WAIT_DEWORM', state: 'BLOCKED', fromKey: dewormEarliest, doneKey: null },
        { code: 'DEWORM', state: 'BLOCKED', fromKey: dewormEarliest, doneKey: null },
        { code: 'WAIT_VACCINE', state: 'BLOCKED', fromKey: null, doneKey: null },
        { code: 'VACCINE', state: 'BLOCKED', fromKey: vaccineEarliest, doneKey: null },
      ],
    };
  }

  const steps: NewAnimalCareStep[] = [
    done('REGISTER', registered),
    { code: 'WAIT_DEWORM', state: today < (dewormEarliest ?? registered) ? 'WAIT' : 'DONE', fromKey: dewormEarliest, doneKey: dewormEarliest },
  ];

  if (lastDewormKey !== null) {
    steps.push(done('DEWORM', lastDewormKey));
  } else {
    steps.push({
      code: 'DEWORM',
      state: today < (dewormEarliest ?? registered) ? 'BLOCKED' : 'DUE',
      fromKey: dewormEarliest,
      doneKey: null,
    });
  }

  if (lastDewormKey !== null) {
    const waiting = vaccineFromDeworm !== null && today < vaccineFromDeworm;
    steps.push({
      code: 'WAIT_VACCINE',
      state: waiting ? 'WAIT' : 'DONE',
      fromKey: vaccineFromDeworm,
      doneKey: vaccineFromDeworm,
    });
    steps.push({
      code: 'VACCINE',
      state: waiting ? 'BLOCKED' : 'DUE',
      fromKey: vaccineFromDeworm,
      doneKey: null,
    });
    return { registrationKey: registered, lastDewormKey, dewormEarliestKey: dewormEarliest, vaccineEarliestKey: vaccineEarliest, steps };
  }

  const heldByDewormer = diffDays(registered, today) !== null && (diffDays(registered, today) as number) < policy.maxHoldDays;
  steps.push({
    code: 'WAIT_VACCINE',
    state: heldByDewormer ? 'BLOCKED' : 'DONE',
    fromKey: vaccineFromDeworm,
    doneKey: null,
  });
  steps.push({
    code: 'VACCINE',
    state: heldByDewormer ? 'BLOCKED' : 'DUE',
    fromKey: vaccineEarliest,
    doneKey: null,
  });
  return { registrationKey: registered, lastDewormKey, dewormEarliestKey: dewormEarliest, vaccineEarliestKey: vaccineEarliest, steps };
}

/** Today's key, re-exported so callers do not reach into the flock rules. */
export function careTodayKey(now: Date = new Date()): DateKey {
  return todayKey(now);
}
