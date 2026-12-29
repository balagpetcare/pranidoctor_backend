import { describe, expect, it } from 'vitest';
import { checkModeForType } from '../partner-auth/service-modes.rules.js';
import { deliveryAllowedForCategory } from './offering-delivery.rules.js';

describe('surgery delivery', () => {
  it('allows only home visits and the clinic', () => {
    expect(checkModeForType('SURGERY', 'HOME_VISIT').ok).toBe(true);
    for (const mode of ['ONLINE_CONSULTATION', 'EMERGENCY_CALL', 'EMERGENCY_HOME', 'FIELD_SERVICE'] as const) {
      expect(checkModeForType('SURGERY', mode).ok).toBe(false);
      expect(deliveryAllowedForCategory('SURGERY', mode)).toBe(false);
    }
    expect(deliveryAllowedForCategory('SURGERY', 'HOME_VISIT')).toBe(true);
    expect(checkModeForType('SURGERY', 'CLINIC_VISIT').ok).toBe(true);
    expect(deliveryAllowedForCategory('SURGERY', 'CLINIC_VISIT')).toBe(true);
    expect(deliveryAllowedForCategory('CONSULTATION', 'ONLINE_CONSULTATION')).toBe(true);
  });
});
