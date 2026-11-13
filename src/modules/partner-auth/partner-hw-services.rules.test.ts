import { describe, expect, it } from 'vitest';

import { normalizeHwServices, readHwServices } from './partner-hw-services.service.js';

describe('health worker services', () => {
  it('rejects duplicates, empties and bad fees', () => {
    expect(normalizeHwServices([{ name: 'ইনজেকশন' }, { name: 'ইনজেকশন' }]).ok).toBe(false);
    expect(normalizeHwServices([{ name: ' ' }]).ok).toBe(false);
    expect(normalizeHwServices([{ name: 'স্যালাইন', feeBdt: -1 }]).ok).toBe(false);
    expect(normalizeHwServices([{ name: 'স্যালাইন', feeBdt: 300 }])).toMatchObject({ ok: true });
  });
  it('reads legacy string arrays', () => {
    expect(readHwServices({ services: ['injection'] })).toEqual([{ code: 'svc-1', name: 'injection', feeBdt: null, active: true }]);
    expect(readHwServices(null)).toEqual([]);
  });
});
