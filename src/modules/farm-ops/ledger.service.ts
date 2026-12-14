/** Farm ledger (আয়-ব্যয়). Owner and manager write and read; workers see nothing here. */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok } from '../service-flow/result.js';
import { keyFromDbDate, todayKey } from '../vaccination/flock-age.rules.js';
import { milkLitersBetween } from './daily-log.service.js';
import { can } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';
import { directionOf, monthRange, resolveAmount, summarizeLedger, CATEGORY_BN } from './ledger.rules.js';
import { isStage } from './stage.rules.js';

const NOT_FOUND = () => fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
const FORBIDDEN = () => fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি আপনার নেই।');
const toDate = (key: string): Date => new Date(`${key}T00:00:00.000Z`);
const n = (d: { toString(): string } | null): number | null => (d === null ? null : Number(d.toString()));

export interface AddEntryInput {
  category: string;
  amountTk?: number | null | undefined;
  quantity?: number | null | undefined;
  unit?: string | null | undefined;
  unitPriceTk?: number | null | undefined;
  counterparty?: string | null | undefined;
  note?: string | null | undefined;
  date?: string | undefined;
  stage?: string | null | undefined;
  shedId?: string | null | undefined;
  animalId?: string | null | undefined;
}

export async function addLedgerEntry(customerId: string, farmId: string, input: AddEntryInput, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'WRITE_LEDGER')) return FORBIDDEN();
  const amt = resolveAmount(input);
  if (!amt.ok) return fail(422, 'VALIDATION_ERROR', amt.message);
  const direction = directionOf(input.category)!;
  const today = todayKey(now);
  const day = input.date ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return fail(422, 'VALIDATION_ERROR', 'তারিখ সঠিক নয়');
  const prisma = getPrisma();
  if (input.animalId) {
    const an = await prisma.animal.findFirst({ where: { id: input.animalId, farmId, deletedAt: null }, select: { id: true } });
    if (!an) return fail(422, 'ANIMAL_NOT_FOUND', 'এই খামারে পশুটি নেই।');
  }
  const row = await prisma.farmLedgerEntry.create({
    data: {
      farmId,
      direction,
      category: input.category,
      amountTk: amt.amountTk,
      occurredOn: toDate(day),
      shedId: input.shedId ?? null,
      stage: input.stage && isStage(input.stage) ? input.stage : null,
      animalId: input.animalId ?? null,
      counterparty: input.counterparty?.trim().slice(0, 120) || null,
      quantity: input.quantity ?? null,
      unit: input.quantity != null ? (input.unit?.slice(0, 8) ?? (input.category === 'MILK_SALE' ? 'L' : 'KG')) : null,
      unitPriceTk: input.unitPriceTk ?? null,
      note: input.note?.trim().slice(0, 300) || null,
      recordedByCustomerId: customerId,
    },
  });
  return ok({ id: row.id, amountTk: amt.amountTk });
}

export async function hideLedgerEntry(customerId: string, farmId: string, entryId: string) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'WRITE_LEDGER')) return FORBIDDEN();
  const r = await getPrisma().farmLedgerEntry.updateMany({ where: { id: entryId, farmId, deletedAt: null }, data: { deletedAt: new Date() } });
  return r.count ? ok({ hidden: true }) : fail(404, 'ENTRY_NOT_FOUND', 'এন্ট্রি পাওয়া যায়নি।');
}

export async function ledgerMonth(customerId: string, farmId: string, month: string | undefined, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'VIEW_COSTS')) return FORBIDDEN();
  const key = month ?? todayKey(now).slice(0, 7);
  const range = monthRange(key);
  if (!range) return fail(422, 'VALIDATION_ERROR', 'মাস সঠিক নয়');
  const prisma = getPrisma();
  const rows = await prisma.farmLedgerEntry.findMany({ where: { farmId, deletedAt: null, occurredOn: { gte: toDate(range.from), lte: toDate(range.to) } }, orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }], take: 500 });
  const milk = await milkLitersBetween(farmId, range.from, range.to);
  const summary = summarizeLedger(rows.map((r) => ({ direction: r.direction, category: r.category, amountTk: n(r.amountTk) ?? 0, stage: r.stage })), milk);
  return ok({
    role: a.role,
    month: key,
    milkLiters: milk,
    summary: { ...summary, byCategory: summary.byCategory.map((c) => ({ ...c, labelBn: CATEGORY_BN[c.category] ?? c.category })) },
    entries: rows.slice(0, 200).map((r) => ({
      id: r.id,
      direction: r.direction,
      category: r.category,
      labelBn: CATEGORY_BN[r.category] ?? r.category,
      amountTk: n(r.amountTk),
      date: keyFromDbDate(r.occurredOn),
      counterparty: r.counterparty,
      quantity: n(r.quantity),
      unit: r.unit,
      unitPriceTk: n(r.unitPriceTk),
      note: r.note,
    })),
  });
}

/** Month profit for the home screen (null when the caller may not see costs). */
export async function monthNetFor(customerId: string, farmId: string, now: Date = new Date()): Promise<number | null> {
  const r = await ledgerMonth(customerId, farmId, undefined, now);
  return r.ok ? r.data.summary.netTk : null;
}
