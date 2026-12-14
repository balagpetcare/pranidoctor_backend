/** Alerts for the farm home — derived from today's facts, nothing stored. Pure. */
export interface AlertFacts {
  role: 'OWNER' | 'MANAGER' | 'WORKER' | 'VET';
  /** Hour of day in Asia/Dhaka (0–23). */
  hour: number;
  overdueTasks: number;
  pendingRequests: number;
  hasMilkingAnimals: boolean;
  milkLoggedToday: boolean;
  healthReportsToday: number;
  dayClosed: boolean;
  /** Members with a salary set and no payment recorded for last month. */
  unpaidLastMonth: number;
}

export interface FarmAlert {
  code: string;
  severity: 'HIGH' | 'INFO';
  textBn: string;
  /** App screen: tasks | approvals | daily | payroll | close */
  target: string;
}

/** Hours (Dhaka) after which a missing milk entry / unclosed day is worth saying. Product settings, not clinical values. */
export const MILK_REMINDER_HOUR = 11;
export const CLOSE_REMINDER_HOUR = 20;

export function buildAlerts(f: AlertFacts): FarmAlert[] {
  const out: FarmAlert[] = [];
  const bn = (n: number) => String(n);
  if (f.overdueTasks > 0) out.push({ code: 'OVERDUE_TASKS', severity: 'HIGH', textBn: `${bn(f.overdueTasks)}টি কাজ দেরি হয়েছে`, target: 'tasks' });
  if (f.role === 'OWNER' && f.pendingRequests > 0) out.push({ code: 'PENDING_REQUESTS', severity: 'HIGH', textBn: `${bn(f.pendingRequests)}টি অনুরোধ অনুমোদনের অপেক্ষায়`, target: 'approvals' });
  if (f.role !== 'VET' && f.hasMilkingAnimals && !f.milkLoggedToday && f.hour >= MILK_REMINDER_HOUR) out.push({ code: 'MILK_MISSING', severity: 'HIGH', textBn: 'আজ এখনও দুধ লেখা হয়নি', target: 'daily' });
  if (f.healthReportsToday > 0 && (f.role === 'OWNER' || f.role === 'MANAGER')) out.push({ code: 'HEALTH_REPORTED', severity: 'HIGH', textBn: `আজ ${bn(f.healthReportsToday)}টি সমস্যা জানানো হয়েছে`, target: 'daily' });
  if ((f.role === 'OWNER' || f.role === 'MANAGER') && !f.dayClosed && f.hour >= CLOSE_REMINDER_HOUR) out.push({ code: 'DAY_NOT_CLOSED', severity: 'INFO', textBn: 'আজকের দিন বন্ধ করা হয়নি', target: 'close' });
  if ((f.role === 'OWNER' || f.role === 'MANAGER') && f.unpaidLastMonth > 0) out.push({ code: 'SALARY_DUE', severity: 'INFO', textBn: `গত মাসের বেতন বাকি: ${bn(f.unpaidLastMonth)} জন`, target: 'payroll' });
  return out;
}

/** Hour in Asia/Dhaka (UTC+6, no DST). */
export const dhakaHour = (now: Date): number => (now.getUTCHours() + 6) % 24;
