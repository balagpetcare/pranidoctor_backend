import { describe, expect, it } from 'vitest';
import { reproductiveState, validReproDate } from './reproduction.rules.js';

describe('reproductive state', () => {
  it('keeps pregnancy and lactation independent through repeated cycles', () => {
    const events = [
      { event: 'CALVED', date: '2025-01-01' },
      { event: 'INSEMINATED', date: '2025-03-01' },
      { event: 'PREGNANCY_CONFIRMED', date: '2025-05-01', conceptionDate: '2025-03-01' },
    ] as const;
    expect(reproductiveState(events)).toEqual({ pregnant: true, lactating: true, conceptionDate: '2025-03-01', lastInseminationDate: '2025-03-01', lastHeatDate: null, calved: true });
    expect(reproductiveState([...events, { event: 'DRY_OFF', date: '2025-10-01' }])).toEqual({ pregnant: true, lactating: false, conceptionDate: '2025-03-01', lastInseminationDate: '2025-03-01', lastHeatDate: null, calved: true });
    expect(reproductiveState([...events, { event: 'CALVED', date: '2025-12-01' }])).toEqual({ pregnant: false, lactating: true, conceptionDate: null, lastInseminationDate: null, lastHeatDate: null, calved: true });
  });
  it('does not infer pregnancy from heat', () => {
    expect(reproductiveState([{ event: 'HEAT', date: '2025-01-01' }]).pregnant).toBeNull();
  });
  it('rejects invalid and future dates', () => {
    expect(validReproDate('2025-02-30', '2025-12-01')).toBe(false);
    expect(validReproDate('2025-12-02', '2025-12-01')).toBe(false);
    expect(validReproDate('2024-02-29', '2025-12-01')).toBe(true);
  });
});
