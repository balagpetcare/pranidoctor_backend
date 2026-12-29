/**
 * Monthly partner packages: the pure rules.
 *
 * Doctors prepay: they are listed while a package is valid (plus a few grace days). AI technicians postpay: the bill
 * for a finished Dhaka month falls due on the admin's day of the next month, and an overdue bill takes them off the
 * lists. Each rule starts on a date the admin sets; with no date the rule is off and nobody is hidden.
 */
import { aiMonthlyFeeFor, aiPerServiceFeeFor, type AiFeeSettings } from '../partner-auth/partner-fee-policy.js';

const DHAKA_OFFSET_MS = 6 * 3600_000;
export const DAY_MS = 86_400_000;
export const MANUAL_METHODS = ['BKASH', 'NAGAD', 'ROCKET', 'BANK'] as const;
export type ManualMethod = (typeof MANUAL_METHODS)[number];
export type PackageKind = 'DOCTOR' | 'AI_TECHNICIAN';

export type ManualAccount = { method: ManualMethod; number: string; note: string };

export interface PartnerPackageSettings {
  /** From this Dhaka date (`yyyy-mm-dd`) a doctor needs a valid package to be listed. */
  doctorRequiredFrom: string | null;
  doctorGraceDays: number;
  /** First Dhaka month (`yyyy-mm`) billed to AI technicians. */
  technicianBillingFrom: string | null;
  technicianDueDay: number;
  /** How many days before a deadline the partner is warned. */
  warnDays: number;
  onlinePayment: boolean;
  manualAccounts: ManualAccount[];
}

export const DEFAULT_PACKAGE_SETTINGS: PartnerPackageSettings = {
  doctorRequiredFrom: null,
  doctorGraceDays: 3,
  technicianBillingFrom: null,
  technicianDueDay: 10,
  warnDays: 3,
  onlinePayment: true,
  manualAccounts: [],
};

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonthKey = (value: unknown): value is string => typeof value === 'string' && MONTH.test(value);
export const isDateKey = (value: unknown): value is string =>
  typeof value === 'string' && DATE.test(value) && dhakaDateKey(dateKeyStart(value)) === value;

/** Stored JSON over the defaults. A broken date reads as "off": bad data must never hide every provider. */
export function parsePackageSettings(json: unknown): PartnerPackageSettings {
  const d = DEFAULT_PACKAGE_SETTINGS;
  const o = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  const int = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  const accounts = Array.isArray(o.manualAccounts) ? o.manualAccounts : [];
  return {
    doctorRequiredFrom: isDateKey(o.doctorRequiredFrom) ? o.doctorRequiredFrom : null,
    doctorGraceDays: int(o.doctorGraceDays, 0, 30, d.doctorGraceDays),
    technicianBillingFrom: isMonthKey(o.technicianBillingFrom) ? o.technicianBillingFrom : null,
    technicianDueDay: int(o.technicianDueDay, 1, 28, d.technicianDueDay),
    warnDays: int(o.warnDays, 1, 15, d.warnDays),
    onlinePayment: typeof o.onlinePayment === 'boolean' ? o.onlinePayment : d.onlinePayment,
    manualAccounts: accounts.flatMap((raw): ManualAccount[] => {
      const a = raw as Partial<ManualAccount> | null;
      const known = MANUAL_METHODS.find((m) => m === a?.method);
      return known && typeof a?.number === 'string' && a.number.trim()
        ? [{ method: known, number: a.number.trim(), note: typeof a.note === 'string' ? a.note.trim() : '' }]
        : [];
    }),
  };
}

export function dhakaDateKey(at: Date): string {
  return new Date(at.getTime() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}
export const dhakaMonthKey = (at: Date): string => dhakaDateKey(at).slice(0, 7);

/** The moment a Dhaka calendar day begins. */
export function dateKeyStart(key: string): Date {
  return new Date(Date.parse(`${key}T00:00:00.000Z`) - DHAKA_OFFSET_MS);
}

export function shiftMonth(month: string, by: number): string {
  const [year, index] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, index - 1 + by, 1)).toISOString().slice(0, 7);
}

export function monthRange(month: string): { start: Date; end: Date } {
  return { start: dateKeyStart(`${month}-01`), end: dateKeyStart(`${shiftMonth(month, 1)}-01`) };
}

/** Same Dhaka day and time `months` later; the 31st becomes the last day of a shorter month. */
export function addDhakaMonths(at: Date, months: number): Date {
  const local = new Date(at.getTime() + DHAKA_OFFSET_MS);
  const lastDay = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + months + 1, 0)).getUTCDate();
  const next = new Date(local);
  next.setUTCDate(1);
  next.setUTCMonth(local.getUTCMonth() + months);
  next.setUTCDate(Math.min(local.getUTCDate(), lastDay));
  return new Date(next.getTime() - DHAKA_OFFSET_MS);
}

/** Renewing early never loses paid days: the new period starts where the old one ends. */
export function nextPackagePeriod(now: Date, visibleUntil: Date | null, months: number): { start: Date; end: Date } {
  const start = visibleUntil && visibleUntil > now ? visibleUntil : now;
  return { start, end: addDhakaMonths(start, months) };
}

export function doctorRuleActive(settings: PartnerPackageSettings, now: Date): boolean {
  return settings.doctorRequiredFrom !== null && dateKeyStart(settings.doctorRequiredFrom) <= now;
}

export type DoctorState = 'NOT_REQUIRED' | 'FREE' | 'ACTIVE' | 'GRACE' | 'NONE' | 'EXPIRED';

export function doctorState(
  settings: PartnerPackageSettings,
  sub: { visibleUntil: Date | null; freeUntil: Date | null } | null,
  now: Date,
): DoctorState {
  if (sub?.visibleUntil && sub.visibleUntil > now) return 'ACTIVE';
  if (sub?.freeUntil && sub.freeUntil > now) return 'FREE';
  if (!doctorRuleActive(settings, now)) return 'NOT_REQUIRED';
  if (!sub?.visibleUntil) return 'NONE';
  return sub.visibleUntil.getTime() + settings.doctorGraceDays * DAY_MS > now.getTime() ? 'GRACE' : 'EXPIRED';
}

type BillDue = { status: string; dueAt: Date | null; submittedAt: Date | null };

/** A payment reported before the deadline is not punished while the admin checks it. */
export function billOverdue(bill: BillDue, now: Date): boolean {
  if (!bill.dueAt || bill.dueAt > now) return false;
  if (bill.status === 'DUE') return true;
  return bill.status === 'SUBMITTED' && (!bill.submittedAt || bill.submittedAt > bill.dueAt);
}

export type TechnicianState = 'NOT_REQUIRED' | 'FREE' | 'CLEAR' | 'DUE' | 'OVERDUE';

export function technicianState(
  settings: PartnerPackageSettings,
  sub: { freeUntil: Date | null } | null,
  bills: BillDue[],
  now: Date,
): TechnicianState {
  if (sub?.freeUntil && sub.freeUntil > now) return 'FREE';
  if (!settings.technicianBillingFrom) return 'NOT_REQUIRED';
  if (bills.some((b) => billOverdue(b, now))) return 'OVERDUE';
  return bills.some((b) => b.status === 'DUE' || b.status === 'SUBMITTED') ? 'DUE' : 'CLEAR';
}

/** End of the due day in the month after the billed one, and never sooner than the warning time. */
export function billDueAt(month: string, dueDay: number, warnDays: number, now: Date): Date {
  const day = String(dueDay).padStart(2, '0');
  const regular = dateKeyStart(`${shiftMonth(month, 1)}-${day}`).getTime() + DAY_MS;
  const earliest = dateKeyStart(dhakaDateKey(now)).getTime() + (warnDays + 1) * DAY_MS;
  return new Date(Math.max(regular, earliest));
}

/** Finished months that may need a bill, oldest first. */
export function billableMonths(from: string | null, now: Date): string[] {
  if (!from) return [];
  const months: string[] = [];
  for (let m = shiftMonth(dhakaMonthKey(now), -1); m >= from && months.length < 12; m = shiftMonth(m, -1)) months.unshift(m);
  return months;
}

export type TechnicianBill = {
  monthlyFeeBdt: number;
  serviceFeeBdt: number;
  services: number;
  waived: 'DOCTOR' | 'FREE' | 'JOINING_MONTH' | 'TARGET' | null;
  totalBdt: number;
};

export function technicianBill(input: {
  fees: AiFeeSettings;
  isDoctor: boolean;
  joinedAt: Date;
  freeUntil: Date | null;
  customFeeBdt: number | null;
  period: { start: Date; end: Date };
  servicePrices: number[];
  /** The count shown to the technician for the waiver; can include visits billed another way. */
  waiverCount: number;
}): TechnicianBill {
  const fees = input.customFeeBdt === null ? input.fees : { ...input.fees, monthlyFeeBdt: input.customFeeBdt };
  const serviceFeeBdt = input.servicePrices.reduce((sum, price) => sum + aiPerServiceFeeFor(fees, price), 0);
  const waived = input.isDoctor
    ? 'DOCTOR'
    : input.freeUntil && input.freeUntil >= input.period.end
      ? 'FREE'
      : input.joinedAt > input.period.start
        ? 'JOINING_MONTH'
        : input.waiverCount >= fees.monthlyFeeWaiverServices
          ? 'TARGET'
          : null;
  const monthlyFeeBdt = waived ? 0 : aiMonthlyFeeFor('AI_TECHNICIAN', fees, input.waiverCount);
  return { monthlyFeeBdt, serviceFeeBdt, services: input.servicePrices.length, waived, totalBdt: monthlyFeeBdt + serviceFeeBdt };
}

/** Wallet apps show references in capitals; spaces come from copying. */
export function cleanTrxRef(raw: string): string | null {
  const value = raw.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z0-9-]{6,40}$/.test(value) ? value : null;
}
