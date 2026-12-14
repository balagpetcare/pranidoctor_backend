/** Attendance and monthly payroll. Owner and manager only; paying a salary also writes a WAGE entry to the ledger. */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok } from '../service-flow/result.js';
import { keyFromDbDate, todayKey } from '../vaccination/flock-age.rules.js';
import { can } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';
import { addLedgerEntry } from './ledger.service.js';
import { monthRange } from './ledger.rules.js';
import { computePayroll, daysInMonthOf, isAttendance } from './payroll.rules.js';

const NOT_FOUND = () => fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
const FORBIDDEN = () => fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি আপনার নেই।');
const toDate = (key: string): Date => new Date(`${key}T00:00:00.000Z`);
const n = (d: { toString(): string } | null): number | null => (d === null ? null : Number(d.toString()));

async function activeMember(farmId: string, memberId: string) {
  return getPrisma().farmMember.findFirst({ where: { id: memberId, farmId, status: { not: 'REMOVED' } } });
}

export async function setSalary(customerId: string, farmId: string, memberId: string, salaryTk: number | null) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'WRITE_LEDGER')) return FORBIDDEN();
  if (salaryTk !== null && (!Number.isFinite(salaryTk) || salaryTk <= 0 || salaryTk > 10_000_000)) return fail(422, 'VALIDATION_ERROR', 'বেতনের অঙ্ক সঠিক নয়');
  const m = await activeMember(farmId, memberId);
  if (!m) return fail(404, 'MEMBER_NOT_FOUND', 'সদস্য পাওয়া যায়নি।');
  await getPrisma().farmMember.update({ where: { id: memberId }, data: { monthlySalaryTk: salaryTk } });
  return ok({ saved: true });
}

export async function markAttendance(customerId: string, farmId: string, memberId: string, input: { day?: string | undefined; status: string; note?: string | null | undefined }, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'WRITE_LEDGER')) return FORBIDDEN();
  if (!isAttendance(input.status)) return fail(422, 'VALIDATION_ERROR', 'অবস্থা সঠিক নয়');
  const today = todayKey(now);
  const day = input.day ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return fail(422, 'VALIDATION_ERROR', 'তারিখ সঠিক নয়');
  const m = await activeMember(farmId, memberId);
  if (!m) return fail(404, 'MEMBER_NOT_FOUND', 'সদস্য পাওয়া যায়নি।');
  const paid = await getPrisma().farmPayrollPayment.findUnique({ where: { memberId_month: { memberId, month: day.slice(0, 7) } } });
  if (paid) return fail(409, 'MONTH_PAID', 'এই মাসের বেতন দেওয়া হয়ে গেছে, হাজিরা বদলানো যাবে না।');
  const note = input.note?.trim().slice(0, 120) || null;
  await getPrisma().farmAttendance.upsert({
    where: { memberId_day: { memberId, day: toDate(day) } },
    create: { farmId, memberId, day: toDate(day), status: input.status, note, recordedByCustomerId: customerId },
    update: { status: input.status, note, recordedByCustomerId: customerId },
  });
  return ok({ saved: true });
}

export async function payrollMonth(customerId: string, farmId: string, month: string | undefined, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'VIEW_COSTS')) return FORBIDDEN();
  const today = todayKey(now);
  const key = month ?? today.slice(0, 7);
  const range = monthRange(key);
  const dim = daysInMonthOf(key);
  if (!range || !dim) return fail(422, 'VALIDATION_ERROR', 'মাস সঠিক নয়');
  const prisma = getPrisma();
  const members = await prisma.farmMember.findMany({ where: { farmId, status: { not: 'REMOVED' } }, orderBy: { createdAt: 'asc' } });
  const ids = members.map((m) => m.id);
  const [marks, payments] = await Promise.all([
    ids.length ? prisma.farmAttendance.findMany({ where: { memberId: { in: ids }, day: { gte: toDate(range.from), lte: toDate(range.to) } } }) : [],
    ids.length ? prisma.farmPayrollPayment.findMany({ where: { memberId: { in: ids }, month: key } }) : [],
  ]);
  const lines = members.map((m) => {
    const mine = marks.filter((x) => x.memberId === m.id);
    const calc = computePayroll({ salaryTk: n(m.monthlySalaryTk), daysInMonth: dim, marks: mine });
    const pay = payments.find((p) => p.memberId === m.id);
    const todayMark = mine.find((x) => keyFromDbDate(x.day) === today)?.status ?? null;
    return { memberId: m.id, name: m.displayName ?? m.phone, role: m.role, salaryTk: n(m.monthlySalaryTk), todayMark, ...calc, paidTk: pay ? n(pay.amountTk) : null };
  });
  const totalPayable = lines.reduce((s, l) => s + (l.paidTk === null ? (l.payableTk ?? 0) : 0), 0);
  return ok({ role: a.role, month: key, daysInMonth: dim, lines, totalDueTk: Math.round(totalPayable * 100) / 100 });
}

export async function payMonth(customerId: string, farmId: string, memberId: string, month: string, amountTk: number | undefined, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'WRITE_LEDGER')) return FORBIDDEN();
  const dim = daysInMonthOf(month);
  if (!dim) return fail(422, 'VALIDATION_ERROR', 'মাস সঠিক নয়');
  if (month > todayKey(now).slice(0, 7)) return fail(422, 'VALIDATION_ERROR', 'ভবিষ্যতের মাসের বেতন দেওয়া যাবে না');
  const m = await activeMember(farmId, memberId);
  if (!m) return fail(404, 'MEMBER_NOT_FOUND', 'সদস্য পাওয়া যায়নি।');
  const prisma = getPrisma();
  if (await prisma.farmPayrollPayment.findUnique({ where: { memberId_month: { memberId, month } } })) return fail(409, 'ALREADY_PAID', 'এই মাসের বেতন আগেই দেওয়া হয়েছে।');
  const range = monthRange(month)!;
  const marks = await prisma.farmAttendance.findMany({ where: { memberId, day: { gte: toDate(range.from), lte: toDate(range.to) } } });
  const calc = computePayroll({ salaryTk: n(m.monthlySalaryTk), daysInMonth: dim, marks });
  const amount = amountTk ?? calc.payableTk;
  if (amount === null || amount === undefined || !(amount > 0)) return fail(422, 'VALIDATION_ERROR', 'বেতনের অঙ্ক ঠিক করুন');
  const led = await addLedgerEntry(customerId, farmId, { category: 'WAGE', amountTk: amount, counterparty: m.displayName ?? m.phone, note: `বেতন ${month}` }, now);
  if (!led.ok) return led;
  await prisma.farmPayrollPayment.create({ data: { farmId, memberId, month, amountTk: amount, ledgerEntryId: led.data.id, recordedByCustomerId: customerId } });
  return ok({ paidTk: amount });
}
