import { describe, expect, it } from 'vitest';

import { buildHistory, countByKind, type HistoryRows } from './history.rules.js';

const d = (s: string) => new Date(s);
const base: HistoryRows = {
  animal: { id: 'a1', name: 'টেস্ট ষাঁড়', createdAt: d('2026-11-01T05:00:00Z') },
  measurements: [
    { id: 'm1', source: 'TAPE', weightKg: 300, heartGirthCm: null, bodyLengthCm: null, measuredAt: d('2026-11-02T05:00:00Z'), note: null },
    { id: 'm2', source: 'KNOWN', weightKg: 312.4, heartGirthCm: null, bodyLengthCm: null, measuredAt: d('2026-11-20T05:00:00Z'), note: null },
  ],
  batchWeights: [{ id: 'b1', weightKg: 312.4, recordedAt: d('2026-11-20T06:00:00Z'), method: 'SCALE', note: null }],
  vaccines: [{ id: 'v1', administeredOn: d('2026-11-10'), diseaseBn: 'ক্ষুরা রোগ', productBn: 'FMD-Vac', doseNo: 1, doseText: null, batchNo: 'B7', source: 'VET', verification: 'VERIFIED', byName: 'ডা. রহিম', notes: null }],
  deworms: [{ id: 'w1', administeredOn: d('2026-11-12'), targetBn: 'কৃমি', productBn: null, typedName: 'Albendazole', weightKg: 305, doseText: null, source: 'OWNER', verification: 'UNVERIFIED', byName: null, notes: null }],
  rations: [
    { id: 'r1', createdAt: d('2026-11-05T05:00:00Z'), selectedTier: 'BALANCED', costBdtPerDay: 200, versionNo: 1, source: 'FARMER', kind: null, packageKey: null, lineNames: ['ঘাস', 'খড়', 'ভুসি'], emergency: null },
    { id: 'r2', createdAt: d('2026-11-25T05:00:00Z'), selectedTier: 'HIGH', costBdtPerDay: 260, versionNo: 2, source: 'SPECIALIST', kind: null, packageKey: null, lineNames: ['ঘাস', 'খড়', 'খৈল'], emergency: { reason: 'NOT_AVAILABLE' } },
  ],
  checkins: [{ id: 'c1', dayKey: '2026-11-28', status: 'LESS_APPETITE', signs: ['NOT_EATING', 'FEVER'], note: null, updatedAt: d('2026-11-28T04:00:00Z') }],
};

describe('buildHistory', () => {
  const ev = buildHistory(base);
  it('is newest first', () => {
    const times = ev.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);
    expect(ev[0]!.kind).toBe('CHECKIN');
    expect(ev[ev.length - 1]!.kind).toBe('REGISTERED');
  });
  it('shows the weight change against the previous reading and drops the duplicate batch weigh-in', () => {
    const w = ev.filter((e) => e.kind === 'WEIGHT');
    expect(w).toHaveLength(2);
    expect(w[0]!.summary).toContain('12.4 কেজি বেশি');
  });
  it('says what changed between two rations, including an emergency reason', () => {
    const r = ev.find((e) => e.id === 'rat:r2')!;
    expect(r.title).toBe('রেশন বদলানো হয়েছে');
    expect(r.facts).toEqual(expect.arrayContaining([{ label: 'নতুন যোগ', value: 'খৈল' }, { label: 'বাদ গেছে', value: 'ভুসি' }, { label: 'খরচের পরিবর্তন', value: '+৳60/দিন' }]));
    expect(r.facts.some((f) => f.label === 'জরুরি কারণ')).toBe(true);
    expect(r.by).toBe('বিশেষজ্ঞ');
    expect(ev.find((e) => e.id === 'rat:r1')!.title).toBe('রেশন চালু হয়েছে');
  });
  it('carries vaccine / deworm facts and verification', () => {
    expect(ev.find((e) => e.kind === 'VACCINE')).toMatchObject({ verified: true, by: 'ডাক্তার', dateOnly: true });
    expect(ev.find((e) => e.kind === 'DEWORM')).toMatchObject({ verified: null, summary: 'Albendazole' });
  });
  it('counts by kind', () => {
    expect(countByKind(ev)).toMatchObject({ WEIGHT: 2, VACCINE: 1, DEWORM: 1, RATION: 2, CHECKIN: 1, REGISTERED: 1 });
  });
});
