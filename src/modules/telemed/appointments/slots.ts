import type { SlotInput } from '../../partner-auth/partner-schedule.rules.js';

export const APPOINTMENT_MINUTES = 20;
const DAY = 86_400_000;
const OFFSET = 6 * 3_600_000;

/** Dhaka has a fixed UTC+6 offset. Ranges are exclusive at the end. */
export function appointmentSlots(ranges: SlotInput[], now = new Date(), days = 7): Date[] {
  const local = new Date(now.getTime() + OFFSET);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - OFFSET;
  const slots: Date[] = [];
  const until = now.getTime() + days * DAY;
  for (let day = 0; day <= days; day++) {
    const base = midnight + day * DAY;
    const weekday = new Date(base + OFFSET).getUTCDay();
    for (const range of ranges.filter(r => r.weekday === weekday)) {
      for (let minute = range.startMinute; minute + APPOINTMENT_MINUTES <= range.endMinute; minute += APPOINTMENT_MINUTES) {
        const time = base + minute * 60_000;
        if (time > now.getTime() && time < until) slots.push(new Date(time));
      }
    }
  }
  return [...new Set(slots.map(d => d.getTime()))].sort((a, b) => a - b).map(t => new Date(t));
}
