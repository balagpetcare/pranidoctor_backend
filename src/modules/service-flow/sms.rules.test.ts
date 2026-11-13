import { describe, expect, it } from 'vitest';

import { checkTemplates, DEFAULT_SMS_TEMPLATES, formatSlotBn, renderTemplate } from './sms.rules.js';

describe('sms templates', () => {
  it('fills placeholders and drops unknown ones', () => {
    expect(renderTemplate('{service} - {time}{x}', { service: 'চেকআপ', time: 'কাল' })).toBe('চেকআপ - কাল');
  });
  it('default instant text mentions the wait and the refund', () => {
    const t = renderTemplate(DEFAULT_SMS_TEMPLATES.BOOKING_INSTANT, { service: 'কল', minutes: 10 });
    expect(t.includes('10')).toBe(true);
    expect(t.includes('ফেরত')).toBe(true);
  });
  it('edits are validated', () => {
    expect(checkTemplates({ NOPE: 'xxxxxxx' }).ok).toBe(false);
    expect(checkTemplates({ BOOKING_CANCELLED: 'x' }).ok).toBe(false);
    expect(checkTemplates({ BOOKING_CANCELLED: 'বাতিল হয়েছে {service}' }).ok).toBe(true);
  });
  it('formats Dhaka time in Bengali', () => {
    // 2026-11-12 09:30Z = 15:30 Dhaka
    expect(formatSlotBn(new Date('2026-11-12T09:30:00Z'))).toBe('১২ নভেম্বর, বিকাল ৩:৩০');
  });
});
