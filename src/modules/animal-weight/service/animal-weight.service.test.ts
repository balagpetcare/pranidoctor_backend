import { describe, expect, it } from 'vitest';

import { DEFAULT_WEIGHT_CONFIG, type WeightPoint } from '../core/index';
import { gateWeight, getWeightView, previewTape, recordWeight, requireCurrentWeight, type NewWeightRow, type WeightStore } from './animal-weight.service';

const NOW = new Date('2026-11-17T08:00:00Z');
const ago = (n: number): Date => new Date(NOW.getTime() - n * 86_400_000);

function memStore(opts: { species?: string; points?: WeightPoint[]; owner?: string } = {}): WeightStore & { rows: NewWeightRow[] } {
  const points: WeightPoint[] = [...(opts.points ?? [])];
  const rows: NewWeightRow[] = [];
  const animal = { id: 'a1', speciesCode: opts.species ?? 'COW' };
  return {
    rows,
    getConfig: async () => DEFAULT_WEIGHT_CONFIG,
    getOwnedAnimal: async (c, id) => (c === (opts.owner ?? 'c1') && id === 'a1' ? animal : null),
    getAnimal: async (id) => (id === 'a1' ? animal : null),
    listConfirmed: async (_id, limit) => [...points].sort((a, b) => b.measuredAt.getTime() - a.measuredAt.getTime()).slice(0, limit),
    lastTape: async () => null,
    create: async (_id, r) => {
      rows.push(r);
      const p: WeightPoint = { id: `n${rows.length}`, kg: r.weightKg, source: r.source, measuredAt: r.measuredAt };
      points.push(p);
      return p;
    },
  };
}

const p = (id: string, kg: number, d: number): WeightPoint => ({ id, kg, source: 'TAPE', measuredAt: ago(d) });

describe('requireCurrentWeight (the gate)', () => {
  it('no weight → WEIGHT_REQUIRED', async () => {
    const r = await requireCurrentWeight(memStore(), 'a1', 'FEED', NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('WEIGHT_REQUIRED');
      expect(r.messageBn).toContain('ওজন');
    }
  });
  it('old weight → WEIGHT_STALE with the last value', async () => {
    const r = await requireCurrentWeight(memStore({ points: [p('x', 280, 20)] }), 'a1', 'FATTENING', NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('WEIGHT_STALE');
      expect(r.lastKg).toBe(280);
      expect(r.ageDays).toBe(20);
    }
  });
  it('the same 20-day-old weight is fine for the vaccine', async () => {
    const r = await requireCurrentWeight(memStore({ points: [p('x', 280, 20)] }), 'a1', 'VACCINE', NOW);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.kg).toBe(280);
  });
});

describe('recordWeight', () => {
  it('stores a confirmed tape weight and returns the new view', async () => {
    const s = memStore();
    const r = await recordWeight(s, 'c1', 'a1', { method: 'TAPE', heartGirthCm: 165, bodyLengthCm: 115, weightKg: 290 }, NOW);
    expect(r.ok).toBe(true);
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]).toMatchObject({ source: 'TAPE', weightKg: 290, heartGirthCm: 165, bodyLengthCm: 115, note: 'tape-estimate:288.9' });
    if (r.ok) expect(r.data.current).toMatchObject({ status: 'OK', kg: 290, ageDays: 0 });
  });
  it('an exact tape result leaves no note', async () => {
    const s = memStore();
    await recordWeight(s, 'c1', 'a1', { method: 'TAPE', heartGirthCm: 165, bodyLengthCm: 115, weightKg: 288.9 }, NOW);
    expect(s.rows[0]?.note).toBeNull();
  });
  it('refuses an out-of-band weight and stores nothing', async () => {
    const s = memStore();
    const r = await recordWeight(s, 'c1', 'a1', { method: 'TAPE', heartGirthCm: 165, bodyLengthCm: 115, weightKg: 500 }, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('WEIGHT_OUT_OF_BAND');
    expect(s.rows).toHaveLength(0);
  });
  it('a jump asks for confirmation (409) and then goes through', async () => {
    const s = memStore({ points: [p('x', 200, 5)] });
    const a = await recordWeight(s, 'c1', 'a1', { method: 'KNOWN', weightKg: 320 }, NOW);
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.httpStatus).toBe(409);
    expect(s.rows).toHaveLength(0);
    const b = await recordWeight(s, 'c1', 'a1', { method: 'KNOWN', weightKg: 320, acknowledgeJump: true }, NOW);
    expect(b.ok).toBe(true);
    expect(s.rows).toHaveLength(1);
  });
  it('known weight works for any species', async () => {
    const r = await recordWeight(memStore({ species: 'DOG' }), 'c1', 'a1', { method: 'KNOWN', weightKg: 20 }, NOW);
    expect(r.ok).toBe(true);
  });
  it("another customer's animal is 404", async () => {
    const r = await recordWeight(memStore(), 'other', 'a1', { method: 'KNOWN', weightKg: 300 }, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.httpStatus).toBe(404);
  });
  it('several weights keep full history, latest wins', async () => {
    const s = memStore();
    await recordWeight(s, 'c1', 'a1', { method: 'KNOWN', weightKg: 300 }, new Date(NOW.getTime() - 3_600_000));
    const r = await recordWeight(s, 'c1', 'a1', { method: 'KNOWN', weightKg: 304 }, NOW);
    if (r.ok) {
      expect(r.data.history).toHaveLength(2);
      expect(r.data.current).toMatchObject({ kg: 304 });
    }
  });
});

describe('getWeightView / previewTape', () => {
  it('missing weight is reported, not invented', async () => {
    const r = await getWeightView(memStore(), 'c1', 'a1', 'FEED', NOW);
    expect(r.ok && r.data.current.status).toBe('MISSING');
  });
  it('history is oldest → newest and gain is computed', async () => {
    const r = await getWeightView(memStore({ points: [p('c', 320, 0), p('a', 300, 20), p('b', 310, 10)] }), 'c1', 'a1', 'FATTENING', NOW);
    if (r.ok) {
      expect(r.data.history.map((h) => h.id)).toEqual(['a', 'b', 'c']);
      expect(r.data.gain?.gPerDay).toBe(1000);
      expect(r.data.rules.tapeSupported).toBe(true);
    }
  });
  it('preview returns the band and the adjust limits', async () => {
    const r = await previewTape(memStore(), 'c1', 'a1', 165, 115);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toMatchObject({ kg: 288.9, adjustMinKg: 260, adjustMaxKg: 317.8 });
  });
  it('preview rejects 265 cm length with the allowed range', async () => {
    const r = await previewTape(memStore(), 'c1', 'a1', 165, 265);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.messageBn).toContain('70–240');
  });
});

describe('gateWeight', () => {
  it('unknown animal → 404', async () => {
    const r = await gateWeight(memStore(), 'other', 'a1', 'FEED', NOW);
    expect(r.ok === false && r.httpStatus).toBe(404);
  });
  it('no weight → 409 WEIGHT_REQUIRED with the animal id', async () => {
    const r = await gateWeight(memStore(), 'c1', 'a1', 'FEED', NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.httpStatus).toBe(409);
      expect(r.code).toBe('WEIGHT_REQUIRED');
      expect(r.extra).toMatchObject({ animalId: 'a1', validDays: 30 });
    }
  });
  it('old weight → 409 WEIGHT_STALE', async () => {
    const r = await gateWeight(memStore({ points: [p('x', 280, 20)] }), 'c1', 'a1', 'FATTENING', NOW);
    expect(r.ok === false && r.code).toBe('WEIGHT_STALE');
  });
  it('valid weight passes', async () => {
    const r = await gateWeight(memStore({ points: [p('x', 280, 3)] }), 'c1', 'a1', 'FATTENING', NOW);
    expect(r.ok && r.weight.kg).toBe(280);
  });
});
