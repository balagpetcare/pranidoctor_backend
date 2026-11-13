import { describe, expect, it } from 'vitest';

import { DEFAULT_AI_FEE_SETTINGS } from './partner-fee-policy.js';
import { parseAiFeeSettings } from './partner-fee-settings.service.js';

describe('parseAiFeeSettings', () => {
  it('returns defaults for junk', () => {
    expect(parseAiFeeSettings(null)).toEqual(DEFAULT_AI_FEE_SETTINGS);
    expect(parseAiFeeSettings([1])).toEqual(DEFAULT_AI_FEE_SETTINGS);
  });
  it('accepts valid overrides and percent mode', () => {
    const r = parseAiFeeSettings({ perServiceFeePercent: 7, monthlyFeeBdt: 2000 });
    expect(r.perServiceFeePercent).toBe(7);
    expect(r.monthlyFeeBdt).toBe(2000);
    expect(r.perServiceFeeBdt).toBe(50);
  });
  it('can switch back to fixed (null percent) and rejects out-of-range', () => {
    expect(parseAiFeeSettings({ perServiceFeePercent: null }).perServiceFeePercent).toBeNull();
    expect(parseAiFeeSettings({ perServiceFeePercent: 150 }).perServiceFeePercent).toBeNull();
    expect(parseAiFeeSettings({ monthlyFeeBdt: -5 }).monthlyFeeBdt).toBe(1500);
  });
});
