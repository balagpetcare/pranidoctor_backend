import { describe, expect, it } from 'vitest';
import { ageTransition, allowedStages, coordinatorFactsFromStage, nextStageFor, suggestStage, type StageFacts } from './stage.rules.js';

describe('ageTransition', () => {
  it('moves known calves to the appropriate growing stage at the age boundary', () => {
    expect(ageTransition('CALF', 'FEMALE', 5, false)).toBeNull();
    expect(ageTransition('CALF', 'FEMALE', 6, false)).toBe('HEIFER');
    expect(ageTransition('CALF', 'MALE', 6, false)).toBe('GROWING');
    expect(ageTransition('CALF', 'UNKNOWN', 12, false)).toBeNull();
    expect(ageTransition('CALF', 'MALE', null, false)).toBeNull();
    expect(ageTransition('CALF', 'MALE', 12, true)).toBeNull();
    expect(ageTransition('FATTENING', 'MALE', 12, false)).toBeNull();
  });
});

const base: StageFacts = { sex: 'FEMALE', ageMonths: 48, inFatteningBatch: false, daysSinceMilk: null };

describe('suggestStage', () => {
  it('fattening batch wins', () => expect(suggestStage({ ...base, inFatteningBatch: true })).toBe('FATTENING'));
  it('young animal is a calf', () => expect(suggestStage({ ...base, ageMonths: 3 })).toBe('CALF'));
  it('recent milk means milking', () => expect(suggestStage({ ...base, daysSinceMilk: 2 })).toBe('DAIRY_MILKING'));
  it('young female not milking is a heifer', () => expect(suggestStage({ ...base, ageMonths: 20 })).toBe('HEIFER'));
  it('an adult female with no milk record gets no guess', () => expect(suggestStage(base)).toBeNull());
  it('unknown age or sex gives no guess', () => {
    expect(suggestStage({ ...base, ageMonths: null })).toBeNull();
    expect(suggestStage({ ...base, sex: 'UNKNOWN', ageMonths: 48 })).toBeNull();
  });
  it('old milk record does not mean milking', () => expect(suggestStage({ ...base, daysSinceMilk: 90 })).toBeNull());
});

describe('nextStageFor', () => {
  it('calving starts milking from heifer/close-up/dry', () => {
    for (const s of ['HEIFER', 'CLOSE_UP', 'DRY'] as const) expect(nextStageFor(s, 'CALVED', null)).toBe('DAIRY_MILKING');
  });
  it('only a milking cow can be dried off', () => {
    expect(nextStageFor('DAIRY_MILKING', 'DRIED_OFF', null)).toBe('DRY');
    expect(nextStageFor('FATTENING', 'DRIED_OFF', null)).toBeNull();
  });
  it('sick then recovered returns to the previous stage', () => {
    expect(nextStageFor('DRY', 'FALLEN_SICK', null)).toBe('SICK_ISOLATED');
    expect(nextStageFor('SICK_ISOLATED', 'RECOVERED', 'DRY')).toBe('DRY');
    expect(nextStageFor('SICK_ISOLATED', 'RECOVERED', null)).toBeNull();
  });
});

describe('coordinatorFactsFromStage', () => {
  it('states only what the stage says', () => {
    expect(coordinatorFactsFromStage('CLOSE_UP')).toEqual({ pregnant: true, lactating: null, sick: false });
    expect(coordinatorFactsFromStage('DAIRY_MILKING').lactating).toBe(true);
    expect(coordinatorFactsFromStage('SICK_ISOLATED').sick).toBe(true);
  });
  it('unknown or unset stays unknown', () => {
    expect(coordinatorFactsFromStage(null)).toEqual({ pregnant: null, lactating: null, sick: false });
    expect(coordinatorFactsFromStage('DRY').pregnant).toBeNull();
  });
});

describe('suggestStage by section purpose', () => {
  const f = (o: Partial<StageFacts>): StageFacts => ({ sex: 'MALE', ageMonths: 20, inFatteningBatch: false, daysSinceMilk: null, ...o });
  it('an adult bull in a fattening section is fattening', () => expect(suggestStage(f({ sectionPurpose: 'FATTENING' }))).toBe('FATTENING'));
  it('a young heifer in a fattening section is fattening', () => expect(suggestStage(f({ sex: 'FEMALE', ageMonths: 14, sectionPurpose: 'FATTENING' }))).toBe('FATTENING'));
  it('a milking cow stays milking in any section', () => expect(suggestStage(f({ sex: 'FEMALE', ageMonths: 50, daysSinceMilk: 3, sectionPurpose: 'FATTENING' }))).toBe('DAIRY_MILKING'));
  it('a calf stays a calf', () => expect(suggestStage(f({ ageMonths: 3, sectionPurpose: 'FATTENING' }))).toBe('CALF'));
  it('a dairy section gives no guess for an adult bull', () => expect(suggestStage(f({ sectionPurpose: 'DAIRY' }))).toBeNull());
  it('unknown age gives no guess', () => expect(suggestStage(f({ ageMonths: null, sectionPurpose: 'FATTENING' }))).toBeNull());
});

describe('allowedStages', () => {
  it('a bull never gets cow stages', () => {
    const a = allowedStages('MALE', 40);
    expect(a).toContain('FATTENING');
    expect(a).toContain('BREEDING_BULL');
    expect(a).not.toContain('DAIRY_MILKING');
    expect(a).not.toContain('CLOSE_UP');
    expect(a).not.toContain('DRY');
    expect(a).not.toContain('HEIFER');
  });
  it('a cow never becomes a breeding bull', () => {
    const a = allowedStages('FEMALE', 48);
    expect(a).toContain('DAIRY_MILKING');
    expect(a).not.toContain('BREEDING_BULL');
  });
  it('a young animal cannot be milking or a calf when too old', () => {
    expect(allowedStages('FEMALE', 8)).not.toContain('DAIRY_MILKING');
    expect(allowedStages('FEMALE', 30)).not.toContain('CALF');
  });
  it('unknown sex allows nothing until the farmer chooses', () => {
    expect(allowedStages('UNKNOWN', 30)).toEqual([]);
  });
});
