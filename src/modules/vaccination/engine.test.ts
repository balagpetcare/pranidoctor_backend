import { describe, expect, it } from 'vitest';

import { overdueDays, runEngine, type EngineEvent, type EngineRule } from './engine.js';
import type { RuleContent } from './rule.rules.js';
import type { VaccinationSubject } from './subject.adapter.js';

// All numbers are SYNTHETIC test data — not clinical values.
const content = (over: Partial<RuleContent> = {}): RuleContent => ({
  groupCodes: ['G1'],
  sex: 'ALL',
  minAgeDays: 10,
  maxAgeDays: 20,
  doses: [
    { doseNo: 1, offsetDays: null, graceDays: 2 },
    { doseNo: 2, offsetDays: 7, graceDays: 3 },
  ],
  recurringIntervalDays: null,
  recurringGraceDays: null,
  pregnancyPolicy: null,
  lactationPolicy: null,
  unknownHistoryPolicy: null,
  instructionsBn: null,
  sourceNote: 's',
  catchUps: [
    { minAgeDays: 0, maxAgeDays: 100, action: 'START_PRIMARY', doseNo: 1 },
    { minAgeDays: 101, maxAgeDays: null, action: 'VET_REVIEW' },
  ],
  ...over,
});
const rule = (code: string, disease: string, over: Partial<RuleContent> = {}): EngineRule => ({
  ruleVersionId: `v-${code}`,
  ruleCode: code,
  diseaseCode: disease,
  content: content(over),
});
const subject = (over: Partial<VaccinationSubject> = {}): VaccinationSubject => ({
  kind: 'LIVESTOCK',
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
const ev = (disease: string, on: string, verification: EngineEvent['verification'] = 'VERIFIED'): EngineEvent => ({
  id: `e-${disease}-${on}`,
  diseaseCode: disease,
  administeredOnKey: on,
  verification,
});
const ASOF = '2026-11-09';
const run = (s: VaccinationSubject, rules: EngineRule[], decl: Parameters<typeof runEngine>[0]['historyDeclaration'], events: EngineEvent[] = []) =>
  runEngine({ subject: s, historyDeclaration: decl, events, rules, asOfKey: ASOF });

describe('blockers', () => {
  it('unresolved group → no items', () => {
    expect(run(subject({ groupResolution: 'NEEDS_SELECTION', groupCode: null }), [rule('R', 'D')], 'NONE_GIVEN').blocker).toBe('GROUP_NOT_RESOLVED');
    expect(run(subject({ groupResolution: 'SCHEDULE_UNAVAILABLE', groupCode: null }), [rule('R', 'D')], 'NONE_GIVEN').blocker).toBe('SCHEDULE_UNAVAILABLE');
  });
  it('ignores rules of other groups', () => {
    expect(run(subject(), [rule('R', 'D', { groupCodes: ['OTHER'] })], 'NONE_GIVEN').items).toEqual([]);
  });
});

describe('first dose', () => {
  it('upcoming before min age, with date from birth', () => {
    const o = run(subject({ ageDays: 4, birthKey: '2026-11-05' }), [rule('R', 'D')], null);
    expect(o.items[0]).toMatchObject({ status: 'UPCOMING', doseNo: 1, dueOnKey: '2026-11-15', windowEndKey: '2026-11-25' });
  });
  it('NONE_GIVEN inside window → DUE with window end', () => {
    const o = run(subject({ ageDays: 15, birthKey: '2026-10-25' }), [rule('R', 'D')], 'NONE_GIVEN');
    expect(o.items[0]).toMatchObject({ status: 'DUE', source: 'SCHEDULE', doseNo: 1, dueOnKey: '2026-11-04', windowEndKey: '2026-11-14' });
  });
  it('unanswered history is not treated as none', () => {
    const o = run(subject(), [rule('R', 'D')], null);
    expect(o.items[0]).toMatchObject({ status: 'NEEDS_HISTORY', reasons: ['HISTORY_NOT_DECLARED'] });
  });
});

describe('catch-up (unknown history)', () => {
  it('UNKNOWN uses the current-age band and starts today', () => {
    const o = run(subject({ ageDays: 60, birthKey: '2026-09-10' }), [rule('R', 'D')], 'UNKNOWN');
    expect(o.items[0]).toMatchObject({ status: 'DUE', source: 'CATCH_UP', doseNo: 1, dueOnKey: ASOF });
  });
  it('band VET_REVIEW → needs review', () => {
    const o = run(subject({ ageDays: 400, birthKey: '2025-10-05' }), [rule('R', 'D')], 'UNKNOWN');
    expect(o.items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['CATCHUP_VET_REVIEW'] });
  });
  it('no matching band → needs review, never a guess', () => {
    const o = run(subject({ ageDays: 60 }), [rule('R', 'D', { catchUps: [] })], 'UNKNOWN');
    expect(o.items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['NO_CATCHUP_BAND'] });
  });
  it('NONE_GIVEN but first window missed → catch-up with reason', () => {
    const o = run(subject({ ageDays: 60, birthKey: '2026-09-10' }), [rule('R', 'D')], 'NONE_GIVEN');
    expect(o.items[0]).toMatchObject({ status: 'DUE', source: 'CATCH_UP', reasons: ['PAST_FIRST_DOSE_WINDOW'] });
  });
  it('SKIP band', () => {
    const o = run(subject({ ageDays: 60 }), [rule('R', 'D', { catchUps: [{ minAgeDays: 0, maxAgeDays: null, action: 'SKIP' }] })], 'UNKNOWN');
    expect(o.items[0]?.status).toBe('SKIPPED');
  });
});

describe('series progression', () => {
  it('next dose follows the last recorded dose (upcoming / due / overdue)', () => {
    const r = [rule('R', 'D')];
    expect(run(subject(), r, 'SOME_GIVEN', [ev('D', '2026-11-05')]).items[0]).toMatchObject({ status: 'UPCOMING', doseNo: 2, dueOnKey: '2026-11-12', windowEndKey: '2026-11-15' });
    expect(run(subject(), r, 'SOME_GIVEN', [ev('D', '2026-11-02')]).items[0]).toMatchObject({ status: 'DUE', dueOnKey: '2026-11-09' });
    const late = run(subject(), r, 'SOME_GIVEN', [ev('D', '2026-10-20')]).items[0];
    expect(late).toMatchObject({ status: 'OVERDUE', windowEndKey: '2026-10-30' });
    expect(overdueDays(late!, ASOF)).toBe(10);
  });
  it('completed series without recurring → COMPLETE', () => {
    const o = run(subject(), [rule('R', 'D')], 'SOME_GIVEN', [ev('D', '2026-10-01'), ev('D', '2026-10-08')]);
    expect(o.items[0]?.status).toBe('COMPLETE');
  });
  it('completed series with recurring interval → booster', () => {
    const r = rule('R', 'D', { recurringIntervalDays: 30, recurringGraceDays: 5 });
    const o = run(subject(), [r], 'SOME_GIVEN', [ev('D', '2026-10-01'), ev('D', '2026-10-10')]);
    expect(o.items[0]).toMatchObject({ status: 'DUE', source: 'BOOSTER', doseNo: 3, dueOnKey: '2026-11-09', windowEndKey: '2026-11-14' });
  });
  it('rejected records are ignored; unverified are used but flagged', () => {
    const r = [rule('R', 'D')];
    const rejected = run(subject(), r, 'NONE_GIVEN', [ev('D', '2026-11-05', 'REJECTED')]);
    expect(rejected.items[0]?.doseNo).toBe(1);
    const unv = run(subject(), r, 'SOME_GIVEN', [ev('D', '2026-11-05', 'UNVERIFIED')]);
    expect(unv.items[0]).toMatchObject({ doseNo: 2, basedOnUnverified: true, reasons: ['HISTORY_UNVERIFIED'] });
  });
});

describe('sex, pregnancy, age, conflicts', () => {
  it('rule for the other sex is omitted; unknown sex needs review', () => {
    expect(run(subject({ sex: 'MALE' }), [rule('R', 'D', { sex: 'FEMALE', pregnancyPolicy: 'DEFER' })], 'NONE_GIVEN').items).toEqual([]);
    expect(run(subject({ sex: 'UNKNOWN' }), [rule('R', 'D', { sex: 'FEMALE', pregnancyPolicy: 'DEFER' })], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['SEX_UNKNOWN'] });
  });
  it('pregnancy policy: defer, contraindicated, unknown', () => {
    const defer = rule('R', 'D', { pregnancyPolicy: 'DEFER' });
    const contra = rule('R', 'D', { pregnancyPolicy: 'CONTRAINDICATED' });
    expect(run(subject({ reproductiveState: 'PREGNANT' }), [defer], 'NONE_GIVEN').items[0]?.status).toBe('DEFERRED');
    expect(run(subject({ reproductiveState: 'PREGNANT' }), [contra], 'NONE_GIVEN').items[0]?.status).toBe('BLOCKED');
    expect(run(subject({ reproductiveState: 'UNKNOWN' }), [defer], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['PREGNANCY_UNKNOWN'] });
    expect(run(subject({ reproductiveState: 'UNKNOWN', sex: 'MALE' }), [defer], 'NONE_GIVEN').items[0]?.status).toBe('DUE');
  });
  it('unknown age → needs review', () => {
    expect(run(subject({ ageDays: null, birthKey: null }), [rule('R', 'D')], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['AGE_UNKNOWN'] });
  });
  it('two active rules for one disease → CONFLICT', () => {
    const o = run(subject(), [rule('R1', 'D'), rule('R2', 'D')], 'NONE_GIVEN');
    expect(o.items).toHaveLength(1);
    expect(o.items[0]).toMatchObject({ status: 'CONFLICT', reasons: ['CONFLICTING_RULES'] });
  });
  it('incomplete rule never recommends', () => {
    expect(run(subject(), [rule('R', 'D', { minAgeDays: null })], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['RULE_INCOMPLETE'] });
  });
  it('is deterministic and sorted by due date', () => {
    const rs = [rule('A', 'DA'), rule('B', 'DB', { minAgeDays: 5, maxAgeDays: 30 })];
    const a = run(subject(), rs, 'NONE_GIVEN');
    const b = run(subject(), [...rs].reverse(), 'NONE_GIVEN');
    expect(a).toEqual(b);
    expect(a.items.map((i) => i.diseaseCode)).toEqual(['DB', 'DA']);
  });
});

describe('lactation gate', () => {
  const defer = rule('R', 'D', { lactationPolicy: 'DEFER' });
  const contra = rule('R', 'D', { lactationPolicy: 'CONTRAINDICATED' });
  it('lactating → deferred / blocked by policy', () => {
    expect(run(subject({ lactationState: 'LACTATING' }), [defer], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'DEFERRED', reasons: ['LACTATING_DEFER'] });
    expect(run(subject({ lactationState: 'LACTATING' }), [contra], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'BLOCKED', reasons: ['LACTATING_CONTRAINDICATED'] });
  });
  it('unanswered is never read as not-lactating', () => {
    expect(run(subject({ lactationState: 'UNKNOWN' }), [defer], 'NONE_GIVEN').items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['LACTATION_UNKNOWN'] });
  });
  it('males, flocks and unrestricted rules are not gated', () => {
    expect(run(subject({ lactationState: 'UNKNOWN', sex: 'MALE' }), [defer], 'NONE_GIVEN').items[0]?.status).toBe('DUE');
    expect(run(subject({ lactationState: 'NOT_APPLICABLE' }), [defer], 'NONE_GIVEN').items[0]?.status).toBe('DUE');
    expect(run(subject({ lactationState: 'LACTATING' }), [rule('R', 'D', { lactationPolicy: 'NO_RESTRICTION' })], 'NONE_GIVEN').items[0]?.status).toBe('DUE');
    expect(run(subject({ lactationState: 'LACTATING' }), [rule('R', 'D')], 'NONE_GIVEN').items[0]?.status).toBe('DUE');
  });
});

describe('unknown-history policy', () => {
  const old = { ageDays: 200, birthKey: '2026-04-23' };
  it('DO_NOT_GIVE blocks, VET_REVIEW asks a vet, ALLOW/null use catch-up bands', () => {
    expect(run(subject(old), [rule('R', 'D', { unknownHistoryPolicy: 'DO_NOT_GIVE' })], 'UNKNOWN').items[0]).toMatchObject({ status: 'BLOCKED', reasons: ['UNKNOWN_HISTORY_DO_NOT_GIVE'] });
    expect(run(subject(old), [rule('R', 'D', { unknownHistoryPolicy: 'VET_REVIEW' })], 'SOME_GIVEN').items[0]).toMatchObject({ status: 'NEEDS_REVIEW', reasons: ['UNKNOWN_HISTORY_VET_REVIEW'] });
    expect(run(subject(old), [rule('R', 'D', { unknownHistoryPolicy: 'ALLOW_CATCH_UP' })], 'UNKNOWN').items[0]?.reasons).toContain('CATCHUP_VET_REVIEW');
    expect(run(subject(old), [rule('R', 'D')], 'UNKNOWN').items[0]?.reasons).toContain('CATCHUP_VET_REVIEW');
  });
  it('does not apply when the owner says none were given', () => {
    expect(run(subject({ ageDays: 15 }), [rule('R', 'D', { unknownHistoryPolicy: 'DO_NOT_GIVE' })], 'NONE_GIVEN').items[0]?.status).toBe('DUE');
  });
});
