import { describe, expect, it } from 'vitest';

import { dhakaDayStart, dhakaMonthStart } from './partner-ai-earnings.js';

/**
 * A technician's day is a Dhaka day. Getting this wrong shifts "today's earnings" by six hours, which is exactly the
 * window a morning insemination falls in.
 */
describe('Dhaka day and month boundaries', () => {
  it('starts the day at 18:00 UTC the previous day', () => {
    const morning = new Date('2026-03-11T03:30:00.000Z'); // 09:30 in Dhaka
    expect(dhakaDayStart(morning).toISOString()).toBe('2026-03-10T18:00:00.000Z');
  });

  it('keeps 00:30 Dhaka on the same day it belongs to, not the UTC day before', () => {
    const justAfterMidnight = new Date('2026-03-10T18:30:00.000Z'); // 00:30 Dhaka, 11 March
    expect(dhakaDayStart(justAfterMidnight).toISOString()).toBe('2026-03-10T18:00:00.000Z');
  });

  it('puts 23:30 Dhaka into the day that is ending, not the next one', () => {
    const lateNight = new Date('2026-03-11T17:30:00.000Z'); // 23:30 Dhaka, 11 March
    expect(dhakaDayStart(lateNight).toISOString()).toBe('2026-03-10T18:00:00.000Z');
  });

  it('starts the month at 18:00 UTC on the last day of the previous month', () => {
    const midMonth = new Date('2026-03-20T09:00:00.000Z');
    expect(dhakaMonthStart(midMonth).toISOString()).toBe('2026-02-28T18:00:00.000Z');
  });

  it('puts 01:00 Dhaka on the first into the new month', () => {
    const firstHours = new Date('2026-02-28T19:00:00.000Z'); // 01:00 Dhaka, 1 March
    expect(dhakaMonthStart(firstHours).toISOString()).toBe('2026-02-28T18:00:00.000Z');
  });
});
