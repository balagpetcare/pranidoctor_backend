import { describe, expect, it } from 'vitest';
import { checkConcentrateLock, concentrateCodes, lockState, LOCK_DAYS } from './ration-lock.js';

const L = (code: string, klass: string) => ({ code, klass });
const prevLines = [L('STRAW', 'DRY_ROUGHAGE'), L('BRAN', 'BYPRODUCT')];
const day = 86_400_000;
const start = new Date('2026-11-01T00:00:00Z');

describe('ration lock', () => {
  it('concentrateCodes ignores roughage', () => {
    expect(concentrateCodes([L('STRAW', 'DRY_ROUGHAGE'), L('B', 'BYPRODUCT'), L('A', 'ENERGY_CONCENTRATE')])).toEqual(['A', 'B']);
  });
  it('locked inside the window, free after it', () => {
    expect(lockState({ validFrom: start }, new Date(start.getTime() + 3 * day)).locked).toBe(true);
    expect(lockState({ validFrom: start }, new Date(start.getTime() + (LOCK_DAYS + 1) * day)).locked).toBe(false);
  });
  it('blocks a concentrate swap, allows same set, allows emergency with a reason', () => {
    const now = new Date(start.getTime() + 2 * day);
    const prev = { validFrom: start, lines: prevLines };
    expect(checkConcentrateLock({ prev, nextLines: prevLines, now }).ok).toBe(true);
    const swapped = [L('STRAW', 'DRY_ROUGHAGE'), L('CAKE', 'PROTEIN_CONCENTRATE')];
    const d = checkConcentrateLock({ prev, nextLines: swapped, now });
    expect(d.ok).toBe(false);
    expect(checkConcentrateLock({ prev, nextLines: swapped, now, emergency: { reason: 'NOT_AVAILABLE' } }).ok).toBe(true);
    expect(checkConcentrateLock({ prev, nextLines: swapped, now, emergency: { reason: 'OTHER' } }).ok).toBe(false);
  });
  it('a specialist release opens the lock', () => {
    const now = new Date(start.getTime() + 2 * day);
    const prev = { validFrom: start, lines: prevLines, releasedBySpecialist: true };
    expect(checkConcentrateLock({ prev, nextLines: [L('CAKE', 'PROTEIN_CONCENTRATE')], now }).ok).toBe(true);
  });
});
