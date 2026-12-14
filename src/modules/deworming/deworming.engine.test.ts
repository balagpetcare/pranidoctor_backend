import { describe, expect, it } from 'vitest';

import { dewormOverdueDays, runDewormEngine, type DewormEngineEvent, type DewormEngineRule, type WeightRecord } from './deworming.engine.js';
import type { DewormRuleContent } from './deworming.rules.js';
import type { VaccinationSubject } from '../vaccination/subject.adapter.js';

// All numbers are SYNTHETIC test data — not clinical values.
const content = (over: Partial<DewormRuleContent> = {}): DewormRuleContent => ({
  groupCodes: ['G1'],
  scheduleMode: 'ROUTINE',
  sex: 'ALL',
  minAgeDays: 10,
  maxAgeDays: null,
  bands: [
    { fromAgeDays: 10, toAgeDays: 29, intervalDays: 5, graceDays: 2 },
    { fromAgeDays: 30, toAgeDays: null, intervalDays: 20, graceDays: 3 },
  ],
  weightRequired: false,
  weightMaxAgeDays: null,
  pregnancyPolicy: null,
  lactationPolicy: null,
  unknownHistoryPolicy: 'VET_REVIEW',
  instructionsBn: null,
  sourceNote: 's',
  ...over,
});
const rule = (code: string, target: string, over: Partial<DewormRuleContent> = {}): DewormEngineRule => ({
  ruleVersionId: `v-${code}`,
  ruleCode: code,
  targetCode: target,
  content: content(over),
});
const subject = (over: Partial<VaccinationSubject> = {}): VaccinationSubject => ({
  kind: 'ANIMAL',
  id: 's1',
  customerId: 'c1',
  unit: 'ANIMAL',
  speciesCode: 'X',
  groupCode: 'G1',
  groupResolution: 'RESOLVED',
  sex: 'FEMALE',
  reproductiveState: 'NOT_PREGNANT',
  lactationState: 'NOT_LACTATING',
  ageDays: 15,
  ageSource: 'DATE_OF_BIRTH',
  birthKey: '2026-10-25',
  trackingStartKey: null,
  issues: [],
  ...over,
});
const ev = (target: string, on: string, verification: DewormEngineEvent['verification'] = 'VERIFIED'): DewormEngineEvent => ({
  id: `e-${target}-${on}`,
  targetCode: target,
  administeredOnKey: on,
  verification,
});
const ASOF = '2026-11-09';
const run = (
  s: VaccinationSubject,
  rules: DewormEngineRule[],
  decl: Parameters<typeof runDewormEngine>[0]['historyDeclaration'],
  events: DewormEngineEvent[] = [],
  latestWeight: WeightRecord | null = null,
) => runDewormEngine({ subject: s, historyDeclaration: decl, events, rules, latestWeight, asOfKey: ASOF });

describe('blockers and scoping', () => {
  it('unresolved group → no items', () => {
    expect(run(subject({ groupResolution: 'NEEDS_SELECTION', groupCode: null }), [rule('R', 'T')], 'NONE_GIVEN').blocker).toBe('GROUP_NOT_RESOLVED');
    expect(run(subject({ groupResolution: 'SCHEDULE_UNAVAILABLE', groupCode: null }), [rule('R', 'T')], 'NONE_GIVEN').blocker).toBe('SCHEDULE_UNAVAILABLE');
  });
  it('ignores rules of other groups and other sexes', () => {
    expect(run(subject(), [rule('R', 'T', { groupCodes: ['OTHER'] })], 'NONE_GIVEN').items).toEqual([]);
    expect(run(subject({ sex: 'MALE' }), [rule('R', 'T', { sex: 'FEMALE', pregnancyPolicy: 'NO_RESTRICTION' })], 'NONE_GIVEN').items).toEqual([]);
  });
  it('unknown sex on a sex-specific rule → NEEDS_REVIEW', () => {
    const o = run(subject({ sex: 'UNKNOWN' }), [rule('R', 'T', { sex: 'FEMALE', pregnancyPolicy: 'NO_RESTRICTION' })], 'NONE_GIVEN');
    expect(o.items[0]?.status).toBe('NEEDS_REVIEW');
    expect(o.items[0]?.reasons).toContain('SEX_UNKNOWN');
  });
  it('two rules for one target → CONFLICT', () => {
    const o = run(subject(), [rule('R1', 'T'), rule('R2', 'T')], 'NONE_GIVEN');
    expect(o.items).toHaveLength(1);
    expect(o.items[0]?.status).toBe('CONFLICT');
  });
  it('incomplete rule → NEEDS_REVIEW (no guess)', () => {
    const o = run(subject(), [rule('R', 'T', { minAgeDays: null })], 'NONE_GIVEN');
    expect(o.items[0]?.reasons).toContain('RULE_INCOMPLETE');
  });
});

describe('first treatment', () => {
  it('too young → UPCOMING on birth + min age', () => {
    const o = run(subject({ ageDays: 4, birthKey: '2026-11-05' }), [rule('R', 'T')], null);
    expect(o.items[0]).toMatchObject({ status: 'UPCOMING', dueOnKey: '2026-11-15', treatmentNo: 1 });
  });
  it('old enough but history not declared → NEEDS_HISTORY (not "none given")', () => {
    expect(run(subject(), [rule('R', 'T')], null).items[0]?.status).toBe('NEEDS_HISTORY');
  });
  it('NONE_GIVEN and no max age → DUE', () => {
    expect(run(subject(), [rule('R', 'T')], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'DUE', treatmentNo: 1 });
  });
  it('NONE_GIVEN inside the first window uses the window end; past it → catch-up policy', () => {
    const inWin = run(subject({ ageDays: 15, birthKey: '2026-10-25' }), [rule('R', 'T', { maxAgeDays: 20 })], 'NONE_GIVEN');
    expect(inWin.items[0]?.status).toBe('DUE');
    expect(inWin.items[0]?.windowEndKey).toBe('2026-11-14');
    const missed = run(subject({ ageDays: 40, birthKey: '2026-09-30' }), [rule('R', 'T', { maxAgeDays: 20 })], 'NONE_GIVEN');
    expect(missed.items[0]?.status).toBe('NEEDS_REVIEW');
    expect(missed.items[0]?.reasons).toEqual(expect.arrayContaining(['UNKNOWN_HISTORY_VET_REVIEW', 'PAST_FIRST_DOSE_WINDOW']));
  });
  it('unknown history follows the rule policy', () => {
    expect(run(subject(), [rule('R', 'T', { unknownHistoryPolicy: 'VET_REVIEW' })], 'UNKNOWN').items[0]?.status).toBe('NEEDS_REVIEW');
    expect(run(subject(), [rule('R', 'T', { unknownHistoryPolicy: null })], 'SOME_GIVEN').items[0]?.status).toBe('NEEDS_REVIEW');
    const due = run(subject(), [rule('R', 'T', { unknownHistoryPolicy: 'DUE_NOW' })], 'UNKNOWN').items[0];
    expect(due).toMatchObject({ status: 'DUE', source: 'CATCH_UP', dueOnKey: ASOF });
  });
  it('unknown age → NEEDS_REVIEW', () => {
    expect(run(subject({ ageDays: null, birthKey: null }), [rule('R', 'T')], 'NONE_GIVEN').items[0]?.reasons).toContain('AGE_UNKNOWN');
  });
});

describe('follow-up from the recorded treatment (age bands)', () => {
  it('uses the band at the age of the last treatment', () => {
    // age 15 now, treated 4 days ago at age 11 → band interval 5 → due tomorrow-ish: 2026-11-05 + 5 = 2026-11-10
    const o = run(subject({ ageDays: 15 }), [rule('R', 'T')], 'SOME_GIVEN', [ev('T', '2026-11-05')]);
    expect(o.items[0]).toMatchObject({ status: 'UPCOMING', dueOnKey: '2026-11-10', windowEndKey: '2026-11-12', treatmentNo: 2, source: 'RECURRING' });
  });
  it('DUE inside grace, OVERDUE after', () => {
    // age 22 now; treated 7 days ago at age 15 → interval 5 → due 11-07, window end 11-09 (= as-of) → DUE
    const due = run(subject({ ageDays: 22 }), [rule('R', 'T')], 'SOME_GIVEN', [ev('T', '2026-11-02')]);
    expect(due.items[0]).toMatchObject({ status: 'DUE', dueOnKey: '2026-11-07', windowEndKey: '2026-11-09' });
    // treated 9 days ago at age 13 → due 11-05, window end 11-07 → OVERDUE
    const late = run(subject({ ageDays: 22 }), [rule('R', 'T')], 'SOME_GIVEN', [ev('T', '2026-10-31')]);
    expect(late.items[0]?.status).toBe('OVERDUE');
  });
  it('switches to the longer interval once the animal is in the later band', () => {
    // age now 40, treated 5 days ago at age 35 → band 30+ interval 20 → due 15 days from now
    const o = run(subject({ ageDays: 40 }), [rule('R', 'T')], 'SOME_GIVEN', [ev('T', '2026-11-04')]);
    expect(o.items[0]).toMatchObject({ status: 'UPCOMING', dueOnKey: '2026-11-24', treatmentNo: 2 });
  });
  it('overdue days are counted from the window end', () => {
    const o = run(subject({ ageDays: 40 }), [rule('R', 'T')], 'SOME_GIVEN', [ev('T', '2026-10-01')]);
    // age at last = 40 - 39 = 1 → below first band → NEEDS_REVIEW (no guessed band)
    expect(o.items[0]?.reasons).toContain('NO_BAND_FOR_AGE');
    const o2 = run(subject({ ageDays: 80 }), [rule('R', 'T')], 'SOME_GIVEN', [ev('T', '2026-09-20')]);
    // age at last = 80 - 50 = 30 → interval 20 → due 10-10, window end 10-13 → overdue by 27 days
    expect(o2.items[0]?.status).toBe('OVERDUE');
    expect(dewormOverdueDays(o2.items[0]!, ASOF)).toBe(27);
  });
  it('null interval in the band ends the schedule → COMPLETE', () => {
    const r = rule('R', 'T', { bands: [{ fromAgeDays: 10, toAgeDays: 29, intervalDays: 5, graceDays: 1 }, { fromAgeDays: 30, toAgeDays: null, intervalDays: null, graceDays: 0 }] });
    const o = run(subject({ ageDays: 60 }), [r], 'SOME_GIVEN', [ev('T', '2026-10-20')]);
    expect(o.items[0]?.status).toBe('COMPLETE');
  });
  it('rejected events are ignored; unverified events are flagged', () => {
    const ignored = run(subject(), [rule('R', 'T')], 'NONE_GIVEN', [ev('T', '2026-11-05', 'REJECTED')]);
    expect(ignored.items[0]?.status).toBe('DUE');
    const flagged = run(subject({ ageDays: 15 }), [rule('R', 'T')], 'SOME_GIVEN', [ev('T', '2026-11-05', 'UNVERIFIED')]);
    expect(flagged.items[0]?.basedOnUnverified).toBe(true);
    expect(flagged.items[0]?.reasons).toContain('HISTORY_UNVERIFIED');
  });
  it('a treatment dated in the future is not trusted', () => {
    const o = run(subject({ ageDays: 15 }), [rule('R', 'T')], 'SOME_GIVEN', [ev('T', '2026-12-01')]);
    expect(o.items[0]?.status).toBe('NEEDS_REVIEW');
  });
  it('events of another target are ignored', () => {
    expect(run(subject(), [rule('R', 'T')], 'NONE_GIVEN', [ev('OTHER', '2026-11-05')]).items[0]?.status).toBe('DUE');
  });
});

describe('on-indication rules', () => {
  const onInd = rule('R', 'T', { scheduleMode: 'ON_INDICATION', minAgeDays: null, bands: [], weightRequired: false });
  it('reports NOT_ROUTINE with no date, whatever the history or age', () => {
    for (const decl of [null, 'NONE_GIVEN', 'UNKNOWN'] as const) {
      const it = run(subject({ ageDays: null, birthKey: null }), [onInd], decl).items[0];
      expect(it).toMatchObject({ status: 'NOT_ROUTINE', dueOnKey: null, reasons: ['ON_INDICATION_ONLY'] });
    }
  });
  it('still respects sex scoping', () => {
    const female = rule('R', 'T', { scheduleMode: 'ON_INDICATION', minAgeDays: null, bands: [], weightRequired: false, sex: 'FEMALE', pregnancyPolicy: 'NO_RESTRICTION' });
    expect(run(subject({ sex: 'MALE' }), [female], 'NONE_GIVEN').items).toEqual([]);
  });
});

describe('weight gate', () => {
  const r = rule('R', 'T', { weightRequired: true, weightMaxAgeDays: 7 });
  it('actionable item without weight → NEEDS_WEIGHT', () => {
    const it = run(subject(), [r], 'NONE_GIVEN').items[0];
    expect(it?.status).toBe('NEEDS_WEIGHT');
    expect(it?.reasons).toContain('WEIGHT_MISSING');
  });
  it('stale weight → NEEDS_WEIGHT; fresh weight → DUE', () => {
    expect(run(subject(), [r], 'NONE_GIVEN', [], { kg: 5, measuredOnKey: '2026-10-20' }).items[0]?.reasons).toContain('WEIGHT_STALE');
    expect(run(subject(), [r], 'NONE_GIVEN', [], { kg: 5, measuredOnKey: '2026-11-05' }).items[0]?.status).toBe('DUE');
  });
  it('any weight accepted when no max age is set', () => {
    const lax = rule('R', 'T', { weightRequired: true, weightMaxAgeDays: null });
    expect(run(subject(), [lax], 'NONE_GIVEN', [], { kg: 5, measuredOnKey: '2020-01-01' }).items[0]?.status).toBe('DUE');
  });
  it('upcoming items do not demand a weight yet', () => {
    expect(run(subject({ ageDays: 4, birthKey: '2026-11-05' }), [r], null).items[0]?.status).toBe('UPCOMING');
  });
});

describe('pregnancy and lactation policies', () => {
  it('pregnant: contraindicated / defer / vet review', () => {
    // Mid-pregnancy (day 120 of 283): inside the open window, so the rule's own policy decides.
    const p = subject({ reproductiveState: 'PREGNANT', speciesCode: 'CATTLE', conceptionKey: '2026-07-11' });
    expect(run(p, [rule('R', 'T', { pregnancyPolicy: 'CONTRAINDICATED' })], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'BLOCKED', reasons: ['PREGNANT_CONTRAINDICATED'] });
    expect(run(p, [rule('R', 'T', { pregnancyPolicy: 'DEFER' })], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'DEFERRED', reasons: ['PREGNANT_DEFER'] });
    expect(run(p, [rule('R', 'T', { pregnancyPolicy: 'VET_REVIEW' })], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['PREGNANT_VET_REVIEW'] });
  });
  it('PRODUCT_CHECK keeps the item and adds an advisory', () => {
    // Mid-pregnancy (day 120 of 283): inside the open window, so the rule's own policy decides.
    const p = subject({ reproductiveState: 'PREGNANT', speciesCode: 'CATTLE', conceptionKey: '2026-07-11' });
    const it = run(p, [rule('R', 'T', { pregnancyPolicy: 'PRODUCT_CHECK' })], 'NONE_GIVEN').items[0];
    expect(it?.status).toBe('DUE');
    expect(it?.reasons).toContain('CHECK_PRODUCT_PREGNANCY');
  });
  it('pregnant with no conception date, or outside the middle window, is held whatever the policy says', () => {
    const rules = [rule('R', 'T', { pregnancyPolicy: 'PRODUCT_CHECK' })];
    expect(run(subject({ reproductiveState: 'PREGNANT', speciesCode: 'CATTLE' }), rules, 'NONE_GIVEN').items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['PREGNANCY_DATE_UNKNOWN'] });
    expect(run(subject({ reproductiveState: 'PREGNANT', speciesCode: 'CATTLE', conceptionKey: '2026-10-20' }), rules, 'NONE_GIVEN').items[0]?.reasons).toContain('PREGNANCY_NO_DEWORM_WINDOW');
    expect(run(subject({ reproductiveState: 'PREGNANT', speciesCode: 'CATTLE', conceptionKey: '2026-02-01' }), rules, 'NONE_GIVEN').items[0]?.reasons).toContain('PREGNANCY_NO_DEWORM_WINDOW');
  });
  it('unknown pregnancy never reads as "no" when a policy exists; males are not gated', () => {
    const u = subject({ reproductiveState: 'UNKNOWN' });
    expect(run(u, [rule('R', 'T', { pregnancyPolicy: 'PRODUCT_CHECK' })], 'NONE_GIVEN').items[0]?.reasons).toContain('PREGNANCY_UNKNOWN');
    expect(run(subject({ sex: 'MALE', reproductiveState: 'UNKNOWN' }), [rule('R', 'T', { pregnancyPolicy: 'DEFER' })], 'NONE_GIVEN').items[0]?.status).toBe('DUE');
  });
  it('lactation: milk-withdrawal advisory, defer, unknown', () => {
    const l = subject({ lactationState: 'LACTATING' });
    const adv = run(l, [rule('R', 'T', { lactationPolicy: 'PRODUCT_CHECK' })], 'NONE_GIVEN').items[0];
    expect(adv?.status).toBe('DUE');
    expect(adv?.reasons).toContain('CHECK_PRODUCT_MILK_WITHDRAWAL');
    expect(run(l, [rule('R', 'T', { lactationPolicy: 'DEFER' })], 'NONE_GIVEN').items[0]?.status).toBe('DEFERRED');
    expect(run(subject({ lactationState: 'UNKNOWN' }), [rule('R', 'T', { lactationPolicy: 'PRODUCT_CHECK' })], 'NONE_GIVEN').items[0]?.reasons).toContain('LACTATION_UNKNOWN');
  });
  it('flocks (not applicable) are never gated', () => {
    const f = subject({ unit: 'FLOCK', sex: 'UNKNOWN', reproductiveState: 'NOT_APPLICABLE', lactationState: 'NOT_APPLICABLE' });
    expect(run(f, [rule('R', 'T', { pregnancyPolicy: 'DEFER', lactationPolicy: 'DEFER' })], 'NONE_GIVEN').items[0]?.status).toBe('DUE');
  });
});

describe('ordering', () => {
  it('sorts by due date', () => {
    const o = run(subject({ ageDays: 15 }), [rule('RB', 'B'), rule('RA', 'A')], 'SOME_GIVEN', [ev('B', '2026-11-04'), ev('A', '2026-11-08')]);
    expect(o.items.map((i) => i.targetCode)).toEqual(['B', 'A']);
  });
});
