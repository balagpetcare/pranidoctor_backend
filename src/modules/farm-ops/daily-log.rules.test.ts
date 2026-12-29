import { describe, expect, it } from 'vitest';
import { summarizeDay, validateLog } from './daily-log.rules.js';

describe('validateLog', () => {
  it('milk needs liters and a session', () => {
    expect(validateLog({ kind: 'MILK', session: 'MORNING' })).not.toBeNull();
    expect(validateLog({ kind: 'MILK', quantity: 12.5 })).not.toBeNull();
    expect(validateLog({ kind: 'MILK', quantity: 12.5, session: 'MORNING' })).toBeNull();
  });
  it('rejects zero, negative and absurd milk', () => {
    expect(validateLog({ kind: 'MILK', quantity: 0, session: 'MORNING' })).not.toBeNull();
    expect(validateLog({ kind: 'MILK', quantity: -2, session: 'MORNING' })).not.toBeNull();
    expect(validateLog({ kind: 'MILK', quantity: 999999, session: 'MORNING' })).not.toBeNull();
  });
  it('feed is fine as per ration without a quantity', () => {
    expect(validateLog({ kind: 'FEED', asPerRation: true })).toBeNull();
    expect(validateLog({ kind: 'FEED' })).not.toBeNull();
    expect(validateLog({ kind: 'FEED', quantity: 40 })).toBeNull();
  });
  it('medicine and health need something to identify them', () => {
    expect(validateLog({ kind: 'MEDICINE' })).not.toBeNull();
    expect(validateLog({ kind: 'MEDICINE', title: 'x' })).toBeNull();
    expect(validateLog({ kind: 'HEALTH', note: 'খোঁড়াচ্ছে' })).toBeNull();
    expect(validateLog({ kind: 'HEALTH' })).not.toBeNull();
  });
});

describe('flock counts', () => {
  it('eggs and deaths need a whole, plausible count', () => {
    for (const kind of ['EGG', 'DEATH'] as const) {
      expect(validateLog({ kind })).not.toBeNull();
      expect(validateLog({ kind, quantity: 2.5 })).not.toBeNull();
      expect(validateLog({ kind, quantity: 9_000_000 })).not.toBeNull();
      expect(validateLog({ kind, quantity: 12, unit: 'KG' })).not.toBeNull();
      expect(validateLog({ kind, quantity: 12, unit: 'COUNT' })).toBeNull();
    }
  });
  it('are totalled for the day', () => {
    const row = { session: null, asPerRation: false };
    expect(summarizeDay([{ kind: 'EGG', quantity: 300, ...row }, { kind: 'EGG', quantity: 120, ...row }, { kind: 'DEATH', quantity: 2, ...row }])).toMatchObject({ eggCount: 420, deathCount: 2, milkTotalL: 0 });
  });
});

describe('summarizeDay', () => {
  it('totals milk by session and counts the rest', () => {
    const s = summarizeDay([
      { kind: 'MILK', quantity: 10.5, session: 'MORNING', asPerRation: false },
      { kind: 'MILK', quantity: 8, session: 'EVENING', asPerRation: false },
      { kind: 'FEED', quantity: null, session: null, asPerRation: true },
      { kind: 'FEED', quantity: 30, session: null, asPerRation: false },
      { kind: 'HEALTH', quantity: null, session: null, asPerRation: false },
    ]);
    expect(s).toMatchObject({ milkMorningL: 10.5, milkEveningL: 8, milkTotalL: 18.5, feedEntries: 2, feedAsPerRation: 1, healthReports: 1 });
  });
});
