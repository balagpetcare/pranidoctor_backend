/** End-of-day closing and the alert list of the farm home. */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok } from '../service-flow/result.js';
import { keyFromDbDate, todayKey } from '../vaccination/flock-age.rules.js';
import { buildAlerts, dhakaHour } from './alerts.rules.js';
import { summarizeDay } from './daily-log.rules.js';
import { can } from './farm-ops.rules.js';
import { farmSummary, resolveAccess } from './farm-ops.service.js';

const NOT_FOUND = () => fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
const FORBIDDEN = () => fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি আপনার নেই।');
const toDate = (key: string): Date => new Date(`${key}T00:00:00.000Z`);
const num = (d: { toString(): string } | null): number => (d === null ? 0 : Number(d.toString()));

export async function isDayClosed(farmId: string, day: string): Promise<boolean> {
  return (await getPrisma().farmDayClose.findUnique({ where: { farmId_day: { farmId, day: toDate(day) } }, select: { id: true } })) !== null;
}

/** Freezes the day's numbers. Owner and manager only; a day can be closed once. */
export async function closeDay(customerId: string, farmId: string, input: { day?: string | undefined; note?: string | null | undefined }, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'WRITE_LEDGER')) return FORBIDDEN();
  const today = todayKey(now);
  const day = input.day ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return fail(422, 'VALIDATION_ERROR', 'তারিখ সঠিক নয়');
  if (await isDayClosed(farmId, day)) return fail(409, 'ALREADY_CLOSED', 'এই দিন আগেই বন্ধ করা হয়েছে।');
  const prisma = getPrisma();
  const [logs, ledger, pending, tasks] = await Promise.all([
    prisma.farmDailyLog.findMany({ where: { farmId, loggedOn: toDate(day), deletedAt: null } }),
    prisma.farmLedgerEntry.findMany({ where: { farmId, occurredOn: toDate(day), deletedAt: null }, select: { direction: true, amountTk: true } }),
    prisma.farmChangeRequest.count({ where: { farmId, status: 'PENDING' } }),
    farmSummary(customerId, farmId, now),
  ]);
  const day$ = summarizeDay(logs.map((r) => ({ kind: r.kind, quantity: r.quantity === null ? null : num(r.quantity), session: r.session, asPerRation: r.asPerRation })));
  const income = ledger.filter((e) => e.direction === 'INCOME').reduce((s, e) => s + num(e.amountTk), 0);
  const expense = ledger.filter((e) => e.direction === 'EXPENSE').reduce((s, e) => s + num(e.amountTk), 0);
  const summary = { ...day$, incomeTk: Math.round(income * 100) / 100, expenseTk: Math.round(expense * 100) / 100, pendingRequests: pending, overdueTasks: tasks.ok ? tasks.data.overdueTasks : 0 };
  await prisma.farmDayClose.create({ data: { farmId, day: toDate(day), summary, note: input.note?.trim().slice(0, 300) || null, closedByCustomerId: customerId } });
  return ok({ day, summary });
}

export async function listDayCloses(customerId: string, farmId: string) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'VIEW_COSTS')) return FORBIDDEN();
  const rows = await getPrisma().farmDayClose.findMany({ where: { farmId }, orderBy: { day: 'desc' }, take: 31 });
  return ok({ closes: rows.map((r) => ({ day: keyFromDbDate(r.day), note: r.note, summary: r.summary })) });
}

export async function farmAlerts(customerId: string, farmId: string, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  const prisma = getPrisma();
  const today = todayKey(now);
  const money = can(a.role, 'VIEW_COSTS');
  const lastMonthDate = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1));
  const lastMonth = `${lastMonthDate.getUTCFullYear()}-${String(lastMonthDate.getUTCMonth() + 1).padStart(2, '0')}`;
  const [sum, pending, milking, milkToday, health, closed, salaried] = await Promise.all([
    farmSummary(customerId, farmId, now),
    a.role === 'OWNER' ? prisma.farmChangeRequest.count({ where: { farmId, status: 'PENDING' } }) : Promise.resolve(0),
    prisma.animal.count({ where: { farmId, deletedAt: null, stage: 'DAIRY_MILKING' } }),
    prisma.farmDailyLog.count({ where: { farmId, kind: 'MILK', loggedOn: toDate(today), deletedAt: null } }),
    money ? prisma.farmDailyLog.count({ where: { farmId, kind: 'HEALTH', loggedOn: toDate(today), deletedAt: null } }) : Promise.resolve(0),
    money ? isDayClosed(farmId, today) : Promise.resolve(true),
    money ? prisma.farmMember.findMany({ where: { farmId, status: { not: 'REMOVED' }, monthlySalaryTk: { not: null } }, select: { id: true } }) : Promise.resolve([]),
  ]);
  const paid = salaried.length ? await prisma.farmPayrollPayment.count({ where: { memberId: { in: salaried.map((m) => m.id) }, month: lastMonth } }) : 0;
  const alerts = buildAlerts({
    role: a.role,
    hour: dhakaHour(now),
    overdueTasks: sum.ok ? sum.data.overdueTasks : 0,
    pendingRequests: pending,
    hasMilkingAnimals: milking > 0,
    milkLoggedToday: milkToday > 0,
    healthReportsToday: health,
    dayClosed: closed,
    unpaidLastMonth: Math.max(0, salaried.length - paid),
  });
  return ok({ role: a.role, alerts });
}
