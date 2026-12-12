import { describe, expect, it } from 'vitest';

import {
  TelemedSettingError,
  resolveCallTokenTtlSeconds,
  resolveMinPayoutPoisha,
  resolveResponseWindowSeconds,
} from './telemed-settings.js';

describe('telemed settings bounds', () => {
  it('uses defaults when unset', () => {
    expect(resolveResponseWindowSeconds(undefined)).toBe(600);
    expect(resolveCallTokenTtlSeconds(null)).toBe(600);
    expect(resolveMinPayoutPoisha(undefined)).toBe(50000n);
  });

  it('enforces the 10–15 minute response window from the brief', () => {
    expect(resolveResponseWindowSeconds(900)).toBe(900);
    expect(() => resolveResponseWindowSeconds(599)).toThrow(TelemedSettingError);
    expect(() => resolveResponseWindowSeconds(901)).toThrow(TelemedSettingError);
    expect(() => resolveResponseWindowSeconds('600')).toThrow(TelemedSettingError);
  });

  it('validates payout minimum as a whole-poisha string', () => {
    expect(resolveMinPayoutPoisha('100000')).toBe(100000n);
    expect(() => resolveMinPayoutPoisha('100.5')).toThrow(TelemedSettingError);
    expect(() => resolveMinPayoutPoisha(100000)).toThrow(TelemedSettingError);
  });
});

import { resolvePayoutWindow } from './telemed-settings.js';

describe('payout window setting', () => {
  it('defaults to days 1–7 and rejects bad ranges', () => {
    expect(resolvePayoutWindow(undefined, undefined)).toEqual({ startDay: 1, endDay: 7 });
    expect(() => resolvePayoutWindow(8, 3)).toThrow(TelemedSettingError);
    expect(() => resolvePayoutWindow(1, 29)).toThrow(TelemedSettingError);
  });
});
