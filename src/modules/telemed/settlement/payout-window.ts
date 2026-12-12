/**
 * Monthly payout window. Doctors are paid in the first week of each month (owner decision, configurable).
 * Dhaka is UTC+6 with no DST, so the local date is computed with a fixed offset.
 */

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

export function dhakaDate(now: Date): { year: number; month: number; day: number } {
  const local = new Date(now.getTime() + DHAKA_OFFSET_MS);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth() + 1, day: local.getUTCDate() };
}

/** True when `now` falls on a day in [startDay, endDay] of the Dhaka month. */
export function isInPayoutWindow(now: Date, startDay = 1, endDay = 7): boolean {
  if (startDay < 1 || endDay > 28 || startDay > endDay) throw new RangeError('Invalid payout window');
  const { day } = dhakaDate(now);
  return day >= startDay && day <= endDay;
}

/** The month whose earnings are paid in the window that contains `now`: the previous calendar month. */
export function payoutPeriodFor(now: Date): { year: number; month: number } {
  const { year, month } = dhakaDate(now);
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}
