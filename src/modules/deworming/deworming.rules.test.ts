import { describe, expect, it } from 'vitest';

import { bandAt, checkDewormTransition, parseDewormPackTargets, parseDewormRulePack, validateDewormRule, type DewormRuleContent } from './deworming.rules.js';

// All numbers are SYNTHETIC test data — not clinical values.
const ok = (over: Partial<DewormRuleContent> = {}): DewormRuleContent => ({
  groupCodes: ['G1'],
  scheduleMode: 'ROUTINE',
  sex: 'ALL',
  minAgeDays: 10,
  maxAgeDays: null,
  bands: [
    { fromAgeDays: 10, toAgeDays: 29, intervalDays: 5, graceDays: 1 },
    { fromAgeDays: 30, toAgeDays: null, intervalDays: 20, graceDays: 2 },
  ],
  weightRequired: true,
  weightMaxAgeDays: 7,
  pregnancyPolicy: null,
  lactationPolicy: null,
  unknownHistoryPolicy: 'VET_REVIEW',
  instructionsBn: null,
  sourceNote: 's',
  ...over,
});
const codes = (c: DewormRuleContent) => validateDewormRule(c).map((i) => i.code);

describe('validateDewormRule', () => {
  it('accepts a complete rule', () => {
    expect(validateDewormRule(ok())).toEqual([]);
  });
  it('requires groups, min age, bands and source', () => {
    expect(codes(ok({ groupCodes: [] }))).toContain('GROUPS_REQUIRED');
    expect(codes(ok({ minAgeDays: null }))).toContain('MIN_AGE_REQUIRED');
    expect(codes(ok({ bands: [] }))).toContain('BANDS_REQUIRED');
    expect(codes(ok({ sourceNote: '  ' }))).toContain('SOURCE_REQUIRED');
  });
  it('rejects gaps, overlaps and a closed last band', () => {
    expect(codes(ok({ bands: [{ fromAgeDays: 10, toAgeDays: 20, intervalDays: 5, graceDays: 0 }, { fromAgeDays: 25, toAgeDays: null, intervalDays: 5, graceDays: 0 }] }))).toContain('BAND_GAP_OR_OVERLAP');
    expect(codes(ok({ bands: [{ fromAgeDays: 10, toAgeDays: 30, intervalDays: 5, graceDays: 0 }, { fromAgeDays: 30, toAgeDays: null, intervalDays: 5, graceDays: 0 }] }))).toContain('BAND_GAP_OR_OVERLAP');
    expect(codes(ok({ bands: [{ fromAgeDays: 10, toAgeDays: 50, intervalDays: 5, graceDays: 0 }] }))).toContain('LAST_BAND_NOT_OPEN');
  });
  it('requires first treatment age to fall inside a band', () => {
    expect(codes(ok({ minAgeDays: 5 }))).toContain('BAND_MIN_AGE_UNCOVERED');
  });
  it('rejects invalid band values', () => {
    expect(codes(ok({ bands: [{ fromAgeDays: 10, toAgeDays: null, intervalDays: 0, graceDays: 0 }] }))).toContain('BAND_INVALID');
    expect(codes(ok({ bands: [{ fromAgeDays: 10, toAgeDays: null, intervalDays: 5, graceDays: -1 }] }))).toContain('BAND_INVALID');
  });
  it('allows a null interval (schedule ends) in the open last band', () => {
    expect(validateDewormRule(ok({ bands: [{ fromAgeDays: 10, toAgeDays: null, intervalDays: null, graceDays: 0 }] }))).toEqual([]);
  });
  it('weightMaxAgeDays only with weightRequired', () => {
    expect(codes(ok({ weightRequired: false, weightMaxAgeDays: 7 }))).toContain('WEIGHT_MAX_AGE_WITHOUT_WEIGHT');
  });
  it('sex-specific policy rules', () => {
    expect(codes(ok({ sex: 'FEMALE', pregnancyPolicy: null }))).toContain('FEMALE_ONLY_NEEDS_PREGNANCY_POLICY');
    expect(codes(ok({ sex: 'MALE', lactationPolicy: 'DEFER' }))).toContain('MALE_ONLY_LACTATION_INVALID');
  });
});

describe('ON_INDICATION rules', () => {
  const onInd = (over: Partial<DewormRuleContent> = {}): DewormRuleContent =>
    ok({ scheduleMode: 'ON_INDICATION', minAgeDays: null, maxAgeDays: null, bands: [], weightRequired: false, weightMaxAgeDays: null, ...over });
  it('is valid without a calendar', () => {
    expect(validateDewormRule(onInd())).toEqual([]);
  });
  it('still needs groups and a source', () => {
    expect(codes(onInd({ groupCodes: [] }))).toContain('GROUPS_REQUIRED');
    expect(codes(onInd({ sourceNote: null }))).toContain('SOURCE_REQUIRED');
  });
  it('rejects a calendar on an on-indication rule', () => {
    expect(codes(onInd({ minAgeDays: 10 }))).toContain('ON_INDICATION_HAS_SCHEDULE');
    expect(codes(onInd({ bands: ok().bands }))).toContain('ON_INDICATION_HAS_SCHEDULE');
  });
  it('parses from a pack without minAge/bands; unknown mode is a structural error', () => {
    const e = { ruleCode: 'DW_ON', targetCode: 'T', groupCodes: ['G1'], scheduleMode: 'ON_INDICATION', weightRequired: false, sourceNote: 's' };
    const r = parseDewormRulePack([e]);
    expect(r.errors).toEqual([]);
    expect(r.entries[0]?.content.scheduleMode).toBe('ON_INDICATION');
    expect(r.entries[0]?.contentIssues).toEqual([]);
    expect(parseDewormRulePack([{ ...e, scheduleMode: 'WHENEVER' }]).errors).toHaveLength(1);
  });
});

describe('bandAt', () => {
  it('finds the containing band', () => {
    const b = ok().bands;
    expect(bandAt(b, 9)).toBeNull();
    expect(bandAt(b, 10)?.intervalDays).toBe(5);
    expect(bandAt(b, 29)?.intervalDays).toBe(5);
    expect(bandAt(b, 30)?.intervalDays).toBe(20);
    expect(bandAt(b, 9999)?.intervalDays).toBe(20);
  });
});

describe('parseDewormRulePack', () => {
  const entry = { ruleCode: 'DW_X', targetCode: 'T', groupCodes: ['G1'], minAgeDays: 10, bands: [{ fromAgeDays: 10, intervalDays: 20, graceDays: 2 }], sourceNote: 's' };
  it('parses a valid entry; missing weightRequired defaults to true', () => {
    const r = parseDewormRulePack({ rules: [entry] });
    expect(r.errors).toEqual([]);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]?.content.weightRequired).toBe(true);
    expect(r.entries[0]?.contentIssues).toEqual([]);
  });
  it('keeps content problems separate from structural errors', () => {
    const r = parseDewormRulePack([{ ...entry, sourceNote: null }]);
    expect(r.errors).toEqual([]);
    expect(r.entries[0]?.contentIssues.map((i) => i.code)).toContain('SOURCE_REQUIRED');
  });
  it('rejects structural problems', () => {
    expect(parseDewormRulePack({}).errors).toHaveLength(1);
    expect(parseDewormRulePack([{ ...entry, ruleCode: 'bad' }]).errors).toHaveLength(1);
    expect(parseDewormRulePack([{ ...entry, targetCode: '' }]).errors).toHaveLength(1);
    expect(parseDewormRulePack([entry, entry]).errors).toHaveLength(1);
    expect(parseDewormRulePack([{ ...entry, pregnancyPolicy: 'MAYBE' }]).errors).toHaveLength(1);
    expect(parseDewormRulePack([{ ...entry, unknownHistoryPolicy: 'GUESS' }]).errors).toHaveLength(1);
  });
});

describe('checkDewormTransition', () => {
  const base = { from: 'DRAFT' as const, to: 'IN_REVIEW' as const, content: ok(), reviewerUserId: null, actorUserId: 'u1' };
  it('allows a complete draft into review', () => {
    expect(checkDewormTransition(base)).toEqual({ ok: true });
  });
  it('blocks review/approval/activation of incomplete content', () => {
    const bad = checkDewormTransition({ ...base, content: ok({ sourceNote: null }) });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.code).toBe('RULE_INCOMPLETE');
      expect(bad.issues?.map((i) => i.code)).toContain('SOURCE_REQUIRED');
    }
  });
  it('rejects transitions outside the shared graph', () => {
    const r = checkDewormTransition({ ...base, to: 'ACTIVE' });
    expect(r).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });
  });
  it('cannot activate without a recorded reviewer', () => {
    expect(checkDewormTransition({ ...base, from: 'APPROVED', to: 'ACTIVE', reviewerUserId: null })).toMatchObject({ ok: false, code: 'REVIEWER_REQUIRED' });
    expect(checkDewormTransition({ ...base, from: 'APPROVED', to: 'ACTIVE', reviewerUserId: 'rev' })).toEqual({ ok: true });
  });
  it('accepts an on-indication rule that has no calendar', () => {
    const c = ok({ scheduleMode: 'ON_INDICATION', minAgeDays: null, maxAgeDays: null, bands: [], weightRequired: false, weightMaxAgeDays: null });
    expect(checkDewormTransition({ ...base, content: c })).toEqual({ ok: true });
  });
});

describe('parseDewormPackTargets', () => {
  it('reads valid targets and skips malformed ones', () => {
    const t = parseDewormPackTargets({ catalog: { targets: [{ code: 'GI_HELMINTHS', nameBn: 'ক', nameEn: 'k' }, { code: 'bad', nameBn: 'x', nameEn: 'x' }, { code: 'NO_NAME' }, null] } });
    expect(t).toEqual([{ code: 'GI_HELMINTHS', nameBn: 'ক', nameEn: 'k' }]);
  });
  it('returns an empty list when the pack has no catalog', () => {
    expect(parseDewormPackTargets({ rules: [] })).toEqual([]);
    expect(parseDewormPackTargets(null)).toEqual([]);
  });
});
