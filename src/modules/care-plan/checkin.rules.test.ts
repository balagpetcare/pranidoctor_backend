import { describe, expect, it } from 'vitest';

import { adviceFor, DEFAULT_CHECKIN_POLICY, healthSignalFrom, normalizeCheckin } from './checkin.rules.js';

const today = '2026-11-15';

describe('normalizeCheckin', () => {
  it('rejects an unknown status', () => {
    expect(normalizeCheckin({ status: 'FINE' })).toBeNull();
    expect(normalizeCheckin({})).toBeNull();
  });
  it('keeps known signs once, drops unknown ones', () => {
    const r = normalizeCheckin({ status: 'SICK', signs: ['FEVER', 'FEVER', 'NOPE', 'LIMPING'] });
    expect(r?.signs).toEqual(['FEVER', 'LIMPING']);
  });
  it('WELL never carries signs; blank notes become null; long notes are cut', () => {
    expect(normalizeCheckin({ status: 'WELL', signs: ['FEVER'], note: '   ' })).toEqual({ status: 'WELL', signs: [], note: null });
    expect(normalizeCheckin({ status: 'SICK', note: 'x'.repeat(500) })?.note).toHaveLength(300);
  });
});

describe('adviceFor', () => {
  it('WELL has no advice, off-feed means watch, sick means doctor', () => {
    expect(adviceFor('WELL').level).toBe('NONE');
    expect(adviceFor('LESS_APPETITE').level).toBe('WATCH');
    expect(adviceFor('SICK').level).toBe('DOCTOR');
  });
  it('the doctor-after hours come from policy (Bengali digits)', () => {
    expect(adviceFor('LESS_APPETITE', { freshDays: 2, escalateAfterHours: 12 }).bodyBn).toContain('১২ ঘণ্টা');
  });
});

describe('healthSignalFrom', () => {
  it('no report → UNKNOWN (never "well")', () => {
    expect(healthSignalFrom(null, today)).toBe('UNKNOWN');
  });
  it('maps today\'s report', () => {
    expect(healthSignalFrom({ dayKey: today, status: 'WELL' }, today)).toBe('WELL');
    expect(healthSignalFrom({ dayKey: today, status: 'LESS_APPETITE' }, today)).toBe('WATCH');
    expect(healthSignalFrom({ dayKey: today, status: 'SICK' }, today)).toBe('SICK');
  });
  it('a stale report says nothing', () => {
    const old = '2026-11-10';
    expect(healthSignalFrom({ dayKey: old, status: 'SICK' }, today)).toBe('UNKNOWN');
  });
  it('a report still inside the fresh window counts', () => {
    expect(healthSignalFrom({ dayKey: '2026-11-13', status: 'SICK' }, today, DEFAULT_CHECKIN_POLICY)).toBe('SICK');
  });
  it('a report dated in the future is ignored', () => {
    expect(healthSignalFrom({ dayKey: '2026-11-16', status: 'SICK' }, today)).toBe('UNKNOWN');
  });
});
