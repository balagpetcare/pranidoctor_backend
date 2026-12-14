/** Attendance and salary arithmetic — pure. Policy: LEAVE is paid, ABSENT unpaid, HALF = half day unpaid; unmarked days count as worked. */
export const ATTENDANCE = ['PRESENT', 'ABSENT', 'LEAVE', 'HALF'] as const;
export type AttendanceStatus = (typeof ATTENDANCE)[number];
export const isAttendance = (v: unknown): v is AttendanceStatus => typeof v === 'string' && (ATTENDANCE as readonly string[]).includes(v);

export interface PayrollInput {
  salaryTk: number | null;
  daysInMonth: number;
  /** Marked days of the month (status per day). */
  marks: ReadonlyArray<{ status: string }>;
}

export interface PayrollLine {
  present: number;
  absent: number;
  leave: number;
  half: number;
  unmarked: number;
  unpaidDays: number;
  payableTk: number | null;
  deductionTk: number | null;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

export function computePayroll(i: PayrollInput): PayrollLine {
  let present = 0, absent = 0, leave = 0, half = 0;
  for (const m of i.marks) {
    if (m.status === 'PRESENT') present += 1;
    else if (m.status === 'ABSENT') absent += 1;
    else if (m.status === 'LEAVE') leave += 1;
    else if (m.status === 'HALF') half += 1;
  }
  const marked = present + absent + leave + half;
  const unmarked = Math.max(0, i.daysInMonth - marked);
  const unpaidDays = absent + half * 0.5;
  if (i.salaryTk === null || !(i.salaryTk > 0) || i.daysInMonth <= 0) return { present, absent, leave, half, unmarked, unpaidDays, payableTk: null, deductionTk: null };
  const perDay = i.salaryTk / i.daysInMonth;
  const deduction = Math.min(i.salaryTk, perDay * unpaidDays);
  return { present, absent, leave, half, unmarked, unpaidDays, payableTk: r2(i.salaryTk - deduction), deductionTk: r2(deduction) };
}

export function daysInMonthOf(month: string): number | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  return new Date(Date.UTC(Number(m[1]), mo, 0)).getUTCDate();
}
