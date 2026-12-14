import { describe, expect, it } from 'vitest';

import {
  DEFAULT_WEIGHT_CONFIG as C,
  adjustBounds,
  averageDailyGain,
  checkJump,
  currentWeight,
  daysBetween,
  estimateFromTape,
  mergeWeightConfig,
  planRecord,
  projectedWeight,
  tapeFormulaFor,
  validateTape,
  validateWeightConfig,
  validityDaysFor,
  type WeightPoint,
} from './weight.rules';

const NOW = new Date('2026-11-17T08:00:00Z'); // 14:00 Dhaka
const daysAgo = (n: number, hour = 8): Date => new Date(NOW.getTime() - n * 86_400_000 + (hour - 8) * 3_600_000);
const pt = (id: string, kg: number, ago: number, source: WeightPoint['source'] = 'TAPE'): WeightPoint => ({ id, kg, source, measuredAt: daysAgo(ago) });
const cow = tapeFormulaFor('COW', C)!;

describe('config', () => {
  it('defaults are valid', () => expect(validateWeightConfig(C)).toEqual([]));
  it('merge fills gaps and ignores bad values', () => {
    const m = mergeWeightConfig({ errorPercent: 7, tapeDivisor: 'x' as unknown as number, validityDays: { fattening: 10 } as never });
    expect(m.errorPercent).toBe(7);
    expect(m.tapeDivisor).toBe(10838);
    expect(m.validityDays).toEqual({ fattening: 10, other: 30 });
  });
  it('rejects nonsense', () => {
    expect(validateWeightConfig({ ...C, adjustLimitPercent: 90 })).toContain('adjustLimitPercent must be between 0 and 50');
    expect(validateWeightConfig({ ...C, girthRangeCm: [200, 100] })).toContain('girthRangeCm must be [min, max]');
  });
});

describe('validity', () => {
  it('fattening 7 days, others 30', () => {
    expect(validityDaysFor('FATTENING', C)).toBe(7);
    expect(validityDaysFor('FEED', C)).toBe(30);
    expect(validityDaysFor('VACCINE', C)).toBe(30);
  });
  it('counts Bangladesh calendar days (UTC+6)', () => {
    // 23:00 UTC on the 16th is 05:00 on the 17th in Dhaka
    expect(daysBetween(new Date('2026-11-16T23:00:00Z'), new Date('2026-11-17T08:00:00Z'))).toBe(0);
    expect(daysBetween(new Date('2026-11-16T17:00:00Z'), new Date('2026-11-17T08:00:00Z'))).toBe(1);
  });
});

describe('currentWeight', () => {
  it('missing when there is no point', () => expect(currentWeight([], NOW, 'FEED', C)).toEqual({ status: 'MISSING', validDays: 30 }));
  it('latest wins, even when several the same day', () => {
    const a: WeightPoint = { id: 'a', kg: 300, source: 'TAPE', measuredAt: daysAgo(2, 4) };
    const b: WeightPoint = { id: 'b', kg: 305, source: 'KNOWN', measuredAt: daysAgo(2, 9) };
    const r = currentWeight([a, b], NOW, 'FEED', C);
    expect(r.status).toBe('OK');
    if (r.status !== 'MISSING') expect(r.kg).toBe(305);
  });
  it('stale after the purpose validity, but still reported', () => {
    const p = [pt('a', 300, 15)];
    const f = currentWeight(p, NOW, 'FATTENING', C);
    expect(f.status).toBe('STALE');
    expect(currentWeight(p, NOW, 'FEED', C).status).toBe('OK');
    if (f.status !== 'MISSING') expect(f.kg).toBe(300);
  });
  it('exact boundary day is still valid, the day after is stale', () => {
    const v = validityDaysFor('FATTENING', C);
    expect(currentWeight([pt('a', 300, v)], NOW, 'FATTENING', C).status).toBe('OK');
    expect(currentWeight([pt('a', 300, v + 1)], NOW, 'FATTENING', C).status).toBe('STALE');
  });
  it('ignores zero/negative weights', () => expect(currentWeight([pt('a', 0, 1), pt('b', -4, 1)], NOW, 'FEED', C).status).toBe('MISSING'));
  it('daysLeft counts down', () => {
    const r = currentWeight([pt('a', 300, 4)], NOW, 'FATTENING', C);
    if (r.status !== 'MISSING') expect(r.daysLeft).toBe(validityDaysFor('FATTENING', C) - 4);
  });
});

describe('tape', () => {
  it('Schaeffer in cm', () => {
    const e = estimateFromTape(165, 115, cow, 5);
    expect(e.kg).toBe(288.9);
    expect(e.minKg).toBe(274.4);
    expect(e.maxKg).toBe(303.3);
  });
  it('gives clear Bengali range messages', () => {
    expect(validateTape(165, 265, cow)[0]).toContain('70–240');
    expect(validateTape(10, 115, cow)[0]).toContain('80–260');
    expect(validateTape(165, 115, cow)).toEqual([]);
  });
  it('goat has its own formula, dog none', () => {
    expect(tapeFormulaFor('GOAT', C)?.divisor).toBe(12000);
    expect(tapeFormulaFor('DOG', C)).toBeNull();
  });
  it('adjust bounds are ±limit', () => expect(adjustBounds(300, C)).toEqual({ minKg: 270, maxKg: 330 }));
});

describe('jump', () => {
  it('warns for a big change within the window', () => {
    const j = checkJump(pt('a', 300, 7), 400, NOW, C)!;
    expect(j.warn).toBe(true);
    expect(j.changePercent).toBe(33.3);
  });
  it('no warning for a normal change or after the window', () => {
    expect(checkJump(pt('a', 300, 7), 310, NOW, C)!.warn).toBe(false);
    expect(checkJump(pt('a', 300, 40), 400, NOW, C)!.warn).toBe(false);
  });
  it('a drop warns too', () => expect(checkJump(pt('a', 300, 3), 200, NOW, C)!.warn).toBe(true));
  it('first weight has no jump', () => expect(checkJump(null, 300, NOW, C)).toBeNull());
});

describe('averageDailyGain', () => {
  it('slope of a clean line', () => {
    const g = averageDailyGain([pt('a', 300, 20), pt('b', 310, 10), pt('c', 320, 0)], NOW, C)!;
    expect(g.gPerDay).toBe(1000);
    expect(g.points).toBe(3);
    expect(g.basisDays).toBe(20);
  });
  it('needs two points spanning 3+ days', () => {
    expect(averageDailyGain([pt('a', 300, 0)], NOW, C)).toBeNull();
    expect(averageDailyGain([pt('a', 300, 2), pt('b', 301, 0)], NOW, C)).toBeNull();
  });
  it('ignores points outside the window', () => {
    expect(averageDailyGain([pt('a', 100, 200), pt('b', 300, 0)], NOW, C)).toBeNull();
  });
  it('negative gain is kept', () => expect(averageDailyGain([pt('a', 320, 10), pt('b', 300, 0)], NOW, C)!.gPerDay).toBe(-2000));
});

describe('planRecord', () => {
  const tape = (w: number, extra: object = {}) => ({ method: 'TAPE' as const, heartGirthCm: 165, bodyLengthCm: 115, weightKg: w, ...extra });
  it('accepts the tape result as is', () => {
    const r = planRecord(tape(289), 'COW', null, NOW, C);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.record).toMatchObject({ source: 'TAPE', weightKg: 289, tapeKg: 288.9, heartGirthCm: 165, bodyLengthCm: 115 });
  });
  it('accepts an adjustment inside the limit', () => expect(planRecord(tape(300), 'COW', null, NOW, C).ok).toBe(true));
  it('rejects an adjustment outside the limit with the band', () => {
    const r = planRecord(tape(400), 'COW', null, NOW, C);
    expect(r.ok).toBe(false);
    if (!r.ok && r.failure.code === 'WEIGHT_OUT_OF_BAND') {
      expect(r.failure.minKg).toBe(260);
      expect(r.failure.maxKg).toBe(317.8);
    }
  });
  it('rejects impossible tape numbers', () => {
    const r = planRecord({ method: 'TAPE', heartGirthCm: 165, bodyLengthCm: 265, weightKg: 289 }, 'COW', null, NOW, C);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failure.code).toBe('INVALID_INPUT');
  });
  it('tape not supported for a dog', () => {
    const r = planRecord(tape(289), 'DOG', null, NOW, C);
    if (!r.ok) expect(r.failure.code).toBe('TAPE_NOT_SUPPORTED');
  });
  it('known weight range', () => {
    expect(planRecord({ method: 'KNOWN', weightKg: 320 }, 'COW', null, NOW, C).ok).toBe(true);
    expect(planRecord({ method: 'KNOWN', weightKg: 3 }, 'COW', null, NOW, C).ok).toBe(false);
    expect(planRecord({ method: 'KNOWN', weightKg: 5000 }, 'COW', null, NOW, C).ok).toBe(false);
  });
  it('a jump needs acknowledgement', () => {
    const prev = pt('a', 200, 5);
    const first = planRecord(tape(289), 'COW', prev, NOW, C);
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.failure.code).toBe('WEIGHT_JUMP');
    const second = planRecord(tape(289, { acknowledgeJump: true }), 'COW', prev, NOW, C);
    expect(second.ok).toBe(true);
  });
});

describe('projectedWeight', () => {
  it('honours a projected (higher) weight within x1.8', () => expect(projectedWeight(360, 300)).toBe(360));
  it('ignores a lower or absurd weight', () => {
    expect(projectedWeight(200, 300)).toBe(300);
    expect(projectedWeight(900, 300)).toBe(300);
    expect(projectedWeight(Number.NaN, 300)).toBe(300);
  });
  it('no request → confirmed weight', () => expect(projectedWeight(undefined, 300)).toBe(300));
  it('exact bounds are allowed', () => {
    expect(projectedWeight(300, 300)).toBe(300);
    expect(projectedWeight(540, 300)).toBe(540);
  });
});
