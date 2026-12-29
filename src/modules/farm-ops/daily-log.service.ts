/** Daily updates — owner, manager and worker write; everyone with farm access reads the day. */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok } from '../service-flow/result.js';
import { todayKey } from '../vaccination/flock-age.rules.js';
import { summarizeDay, validateLog, LOG_KINDS, type LogKind } from './daily-log.rules.js';
import { isDayClosed } from './day-close.service.js';
import { can } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';
import { isStage } from './stage.rules.js';

const NOT_FOUND = () => fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
const FORBIDDEN = () => fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি আপনার নেই।');
const toDate = (key: string): Date => new Date(`${key}T00:00:00.000Z`);
const num = (d: { toString(): string } | null): number | null => (d === null ? null : Number(d.toString()));

export interface AddLogInput {
  kind: LogKind;
  animalId?: string | null | undefined;
  shedId?: string | null | undefined;
  stage?: string | null | undefined;
  session?: string | null | undefined;
  quantity?: number | null | undefined;
  unit?: string | null | undefined;
  asPerRation?: boolean | undefined;
  title?: string | null | undefined;
  note?: string | null | undefined;
  date?: string | undefined;
}

export async function addDailyLog(customerId: string, farmId: string, input: AddLogInput, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'LOG_DAILY')) return FORBIDDEN();
  if (!(LOG_KINDS as readonly string[]).includes(input.kind)) return fail(422, 'VALIDATION_ERROR', 'তথ্য সঠিক নয়');
  const msg = validateLog(input);
  if (msg) return fail(422, 'VALIDATION_ERROR', msg);
  const today = todayKey(now);
  const day = input.date ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return fail(422, 'VALIDATION_ERROR', 'তারিখ সঠিক নয়');
  if (a.role === 'WORKER' && (await isDayClosed(farmId, day))) return fail(409, 'DAY_CLOSED', 'এই দিন বন্ধ হয়ে গেছে। ম্যানেজার বা মালিককে জানান।');
  const prisma = getPrisma();
  let stage = input.stage && isStage(input.stage) ? input.stage : null;
  if (input.animalId) {
    const an = await prisma.animal.findFirst({ where: { id: input.animalId, farmId, deletedAt: null }, select: { stage: true } });
    if (!an) return fail(422, 'ANIMAL_NOT_FOUND', 'এই খামারে পশুটি নেই।');
    stage = isStage(an.stage) ? an.stage : stage;
  }
  const unit = input.kind === 'MILK' ? 'L' : input.kind === 'EGG' || input.kind === 'DEATH' ? 'COUNT' : input.unit && ['KG', 'COUNT', 'L'].includes(input.unit) ? input.unit : input.quantity != null ? 'KG' : null;
  const row = await prisma.farmDailyLog.create({
    data: {
      farmId,
      kind: input.kind,
      animalId: input.animalId ?? null,
      shedId: input.shedId ?? null,
      stage,
      session: input.session ?? null,
      quantity: input.quantity ?? null,
      unit,
      asPerRation: input.asPerRation === true,
      title: input.title?.trim() || null,
      note: input.note?.trim() || null,
      loggedOn: toDate(day),
      recordedByCustomerId: customerId,
    },
  });
  return ok({ id: row.id });
}

export async function listDay(customerId: string, farmId: string, date: string | undefined, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'VIEW_FARM')) return FORBIDDEN();
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayKey(now);
  const prisma = getPrisma();
  const rows = await prisma.farmDailyLog.findMany({ where: { farmId, loggedOn: toDate(day), deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 300 });
  const animalIds = [...new Set(rows.map((r) => r.animalId).filter((x): x is string => !!x))];
  const animals = animalIds.length ? await prisma.animal.findMany({ where: { id: { in: animalIds } }, select: { id: true, name: true } }) : [];
  const names = new Map(animals.map((x) => [x.id, x.name ?? 'নামহীন']));
  const items = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    animalName: r.animalId ? (names.get(r.animalId) ?? null) : null,
    stage: r.stage,
    session: r.session,
    quantity: num(r.quantity),
    unit: r.unit,
    asPerRation: r.asPerRation,
    title: r.title,
    note: r.note,
    mine: r.recordedByCustomerId === customerId,
  }));
  const summary = summarizeDay(rows.map((r) => ({ kind: r.kind, quantity: num(r.quantity), session: r.session, asPerRation: r.asPerRation })));
  return ok({ role: a.role, date: day, items, summary });
}

/** "ভুল ছিল": owner/manager hide any entry; a worker hides his own only. */
export async function hideDailyLog(customerId: string, farmId: string, logId: string) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'LOG_DAILY')) return FORBIDDEN();
  const prisma = getPrisma();
  const row = await prisma.farmDailyLog.findFirst({ where: { id: logId, farmId, deletedAt: null } });
  if (!row) return fail(404, 'LOG_NOT_FOUND', 'এন্ট্রি পাওয়া যায়নি।');
  if (a.role === 'WORKER' && row.recordedByCustomerId !== customerId) return FORBIDDEN();
  await prisma.farmDailyLog.update({ where: { id: logId }, data: { deletedAt: new Date() } });
  return ok({ hidden: true });
}

/** Milk liters recorded in a date range (used by the ledger's cost per liter and the home screen). */
export async function milkLitersBetween(farmId: string, fromKey: string, toKey: string): Promise<number> {
  const r = await getPrisma().farmDailyLog.aggregate({ where: { farmId, kind: 'MILK', deletedAt: null, loggedOn: { gte: toDate(fromKey), lte: toDate(toKey) } }, _sum: { quantity: true } });
  return num(r._sum.quantity ?? null) ?? 0;
}

