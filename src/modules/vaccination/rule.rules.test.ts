import { describe, expect, it } from 'vitest';

import { scopesOverlap, canTransition, checkTransition, isEffectiveOn, parseDoses, parseRulePack, validateRuleContent, type RuleContent } from './rule.rules.js';

// All numbers below are SYNTHETIC test data — not clinical values.
const good = (): RuleContent => ({
  groupCodes: ['G1'],
  sex: 'ALL',
  minAgeDays: 10,
  maxAgeDays: 20,
  doses: [
    { doseNo: 1, offsetDays: null, graceDays: 2 },
    { doseNo: 2, offsetDays: 7, graceDays: 3 },
  ],
  recurringIntervalDays: 100,
  recurringGraceDays: 5,
  pregnancyPolicy: null,
  lactationPolicy: null,
  unknownHistoryPolicy: null,
  instructionsBn: null,
  sourceNote: 'test source',
  catchUps: [
    { minAgeDays: 0, maxAgeDays: 50, action: 'START_PRIMARY', doseNo: 1 },
    { minAgeDays: 51, maxAgeDays: null, action: 'VET_REVIEW' },
  ],
});

describe('validateRuleContent', () => {
  it('accepts a complete rule', () => {
    expect(validateRuleContent(good())).toEqual([]);
  });
  it('requires groups, min age, doses, source', () => {
    const c = { ...good(), groupCodes: [], minAgeDays: null, doses: [], sourceNote: ' ' };
    const codes = validateRuleContent(c).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['GROUPS_REQUIRED', 'MIN_AGE_REQUIRED', 'DOSES_REQUIRED', 'SOURCE_REQUIRED']));
  });
  it('rejects bad dose sequence and offsets', () => {
    const c = good();
    c.doses = [
      { doseNo: 1, offsetDays: 3, graceDays: 0 },
      { doseNo: 3, offsetDays: 0, graceDays: -1 },
    ];
    const codes = validateRuleContent(c).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['DOSE_OFFSET_INVALID', 'DOSE_SEQUENCE_INVALID', 'GRACE_INVALID']));
  });
  it('rejects max age below min age', () => {
    const c = { ...good(), minAgeDays: 30, maxAgeDays: 10 };
    expect(validateRuleContent(c).some((i) => i.code === 'AGE_RANGE_INVALID')).toBe(true);
  });
  it('rejects overlapping catch-up bands', () => {
    const c = good();
    c.catchUps = [
      { minAgeDays: 0, maxAgeDays: 50, action: 'START_PRIMARY' },
      { minAgeDays: 40, maxAgeDays: 90, action: 'SKIP' },
    ];
    expect(validateRuleContent(c).some((i) => i.code === 'CATCHUP_OVERLAP')).toBe(true);
  });
  it('rejects catch-up dose outside the dose list', () => {
    const c = good();
    c.catchUps = [{ minAgeDays: 0, maxAgeDays: null, action: 'START_PRIMARY', doseNo: 5 }];
    expect(validateRuleContent(c).some((i) => i.code === 'CATCHUP_DOSE_INVALID')).toBe(true);
  });
  it('female-only rule needs a pregnancy policy', () => {
    const c = { ...good(), sex: 'FEMALE' as const };
    expect(validateRuleContent(c).some((i) => i.code === 'FEMALE_ONLY_NEEDS_PREGNANCY_POLICY')).toBe(true);
    expect(validateRuleContent({ ...c, pregnancyPolicy: 'DEFER' })).toEqual([]);
  });
  it('recurring grace without interval is invalid', () => {
    const c = { ...good(), recurringIntervalDays: null };
    expect(validateRuleContent(c).some((i) => i.code === 'RECURRING_INVALID')).toBe(true);
  });
});

describe('workflow', () => {
  it('allows only the defined transitions', () => {
    expect(canTransition('DRAFT', 'IN_REVIEW')).toBe(true);
    expect(canTransition('DRAFT', 'ACTIVE')).toBe(false);
    expect(canTransition('ACTIVE', 'DRAFT')).toBe(false);
    expect(canTransition('SUPERSEDED', 'ACTIVE')).toBe(false);
  });
  it('blocks review of an incomplete rule', () => {
    const bad = { ...good(), doses: [] };
    const r = checkTransition({ from: 'DRAFT', to: 'IN_REVIEW', content: bad, reviewerUserId: null, actorUserId: 'u1' });
    expect(r.ok).toBe(false);
  });
  it('blocks activation without a reviewer', () => {
    const r = checkTransition({ from: 'APPROVED', to: 'ACTIVE', content: good(), reviewerUserId: null, actorUserId: 'u1' });
    expect(r).toMatchObject({ ok: false, code: 'REVIEWER_REQUIRED' });
    expect(checkTransition({ from: 'APPROVED', to: 'ACTIVE', content: good(), reviewerUserId: 'v1', actorUserId: 'u1' }).ok).toBe(true);
  });
  it('effective dating applies only to ACTIVE', () => {
    const v = { status: 'ACTIVE' as const, effectiveFromKey: '2026-01-01', effectiveUntilKey: '2026-12-31' };
    expect(isEffectiveOn(v, '2026-06-01')).toBe(true);
    expect(isEffectiveOn(v, '2027-01-01')).toBe(false);
    expect(isEffectiveOn({ ...v, status: 'APPROVED' }, '2026-06-01')).toBe(false);
  });
});

describe('rule pack import', () => {
  it('imports valid entries and flags content issues without rejecting', () => {
    const r = parseRulePack({
      rules: [
        { ruleCode: 'R_ONE', diseaseCode: 'D1', groupCodes: ['G1'], minAgeDays: 5, doses: [{ doseNo: 1 }], sourceNote: 's' },
        { ruleCode: 'R_TWO', diseaseCode: 'D2', groupCodes: [], minAgeDays: null, doses: [] },
      ],
    });
    expect(r.errors).toEqual([]);
    expect(r.entries).toHaveLength(2);
    expect(r.entries[0]?.contentIssues).toEqual([]);
    expect(r.entries[1]?.contentIssues.length).toBeGreaterThan(0);
  });
  it('rejects structural errors and duplicates', () => {
    const r = parseRulePack([{ ruleCode: 'bad code', diseaseCode: 'D' }, { ruleCode: 'R_X', diseaseCode: 'D' }, { ruleCode: 'R_X', diseaseCode: 'D' }, 5]);
    expect(r.errors.map((e) => e.index)).toEqual([0, 2, 3]);
    expect(r.entries).toHaveLength(1);
  });
  it('rejects a file with no list', () => {
    expect(parseRulePack({}).errors).toHaveLength(1);
  });
  it('parseDoses tolerates garbage', () => {
    expect(parseDoses('x')).toEqual([]);
    expect(parseDoses([{ doseNo: 1 }, null, { doseNo: 'a' }])).toEqual([{ doseNo: 1, offsetDays: null, graceDays: 0 }]);
  });
});

describe('scopesOverlap', () => {
  const sc = (groupCodes: string[], sex: 'ALL' | 'MALE' | 'FEMALE', from: string | null = null, until: string | null = null) => ({ groupCodes, sex, effectiveFromKey: from, effectiveUntilKey: until });
  it('needs shared group, compatible sex and overlapping dates', () => {
    expect(scopesOverlap(sc(['A'], 'ALL'), sc(['A', 'B'], 'MALE'))).toBe(true);
    expect(scopesOverlap(sc(['A'], 'ALL'), sc(['B'], 'ALL'))).toBe(false);
    expect(scopesOverlap(sc(['A'], 'MALE'), sc(['A'], 'FEMALE'))).toBe(false);
    expect(scopesOverlap(sc(['A'], 'ALL', null, '2026-06-30'), sc(['A'], 'ALL', '2026-07-01', null))).toBe(false);
    expect(scopesOverlap(sc(['A'], 'ALL', null, '2026-07-01'), sc(['A'], 'ALL', '2026-07-01', null))).toBe(true);
  });
});

describe('lactation / unknown-history policies', () => {
  it('rejects a lactation restriction on a male-only rule', () => {
    const issues = validateRuleContent({ ...good(), sex: 'MALE', lactationPolicy: 'DEFER' });
    expect(issues.map((x) => x.code)).toContain('MALE_ONLY_LACTATION_INVALID');
  });
  it('accepts lactation + unknown-history policies on a female rule', () => {
    expect(validateRuleContent({ ...good(), sex: 'FEMALE', pregnancyPolicy: 'NO_RESTRICTION', lactationPolicy: 'CONTRAINDICATED', unknownHistoryPolicy: 'DO_NOT_GIVE' })).toEqual([]);
  });
});
