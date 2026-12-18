import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { Prisma } from '../../../generated/prisma/index.js';
import { mixCoveredOnDate } from './feed-mix.adapter.js';
import { loadGroupRations } from './feed-today.adapter.js';
import { changedAnimalInputs } from '../../farm-ops/formula-eligibility.js';
import { createPrismaFeedStore, listMainPriceRows } from '../../feed-formulation/service/feed-store.prisma.js';
import { addToFarmFeedList, normalizeFarmFeedList, removeFromFarmFeedList, type FarmFeedListInput } from '../../feed-formulation/service/farm-feed-list.js';
import { markFeedsRemoved, unmarkFeedsRemoved } from '../../feed-formulation/service/farm-feed-removed.js';
import { isPdProductCode, loadFarmLibrary } from '../../feed-formulation/service/farm-library.js';
import {
  addDays,
  buildLedgerEntry,
  buildStoreSummary,
  dailyNeeds,
  DEFAULT_REORDER_DAYS,
  HORIZON_DAYS,
  isIsoDate,
  LEDGER_KINDS,
  planDailyUse,
  type LedgerFact,
  type LedgerKind,
  type PlanRation,
  type StockRow,
} from '../../feed-formulation/service/farm-feed-store.js';

/** Farm feed store API (stock, own prices, purchases, daily use, what to buy). Mobile farmer only. */

const num = (v: Prisma.Decimal | number | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
const bad = (detail?: unknown) => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422, detail === undefined ? undefined : { detail });
async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
/** The farm's calendar day (Bangladesh, UTC+6). */
const farmToday = (): string => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const dateOf = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);
const isoOf = (d: Date): string => d.toISOString().slice(0, 10);
const listKey = (customerId: string): string => `feed.farm-list:${customerId}`;

export async function loadSummary(customerId: string, horizonDays: number) {
  const prisma = getPrisma();
  const today = farmToday();
  // the library is the only source of the farm's feeds (an old farm gets its list made once, here)
  await loadFarmLibrary(customerId);
  const [stockRows, plans, ledgerRows, market, listRow, records] = await Promise.all([
    prisma.farmFeedStock.findMany({ where: { customerId } }),
    prisma.feedRationPlan.findMany({ where: { customerId, status: 'ACTIVE', animalId: { not: null }, animal: { status: 'ACTIVE', deletedAt: null } }, select: { animalId: true, costBdtPerDay: true, ration: true, validFrom: true } }),
    prisma.farmFeedLedger.findMany({ where: { customerId, occurredOn: { gt: dateOf(addDays(today, -31)) } }, include: { stock: { select: { feedCode: true } } } }),
    listMainPriceRows(''),
    prisma.setting.findUnique({ where: { key: listKey(customerId) } }),
    createPrismaFeedStore().listIngredientRecords(),
  ]);
  const names = new Map(records.map((r) => [r.ingredientCode, r.nameBn]));
  const list = normalizeFarmFeedList((listRow?.valueJson ?? null) as FarmFeedListInput | null, new Set(names.keys()));
  const stock: StockRow[] = stockRows.map((s) => ({ feedCode: s.feedCode, nameBn: s.nameBn, klass: s.klass, priceTkPerKg: num(s.priceTkPerKg), onHandKg: Number(s.onHandKg), reorderDays: s.reorderDays, bagKg: num(s.bagKg), isActive: s.isActive }));
  // only feeds that are in the library count as needed; a saved ration that still lists a removed feed is suspended until it is redone
  const inLibrary = new Set([...list.codes, ...list.custom.map((c) => c.code)]);
  const planRations: PlanRation[] = [];
  for (const p of plans) {
    if (!p.animalId || (await changedAnimalInputs(customerId, [p.animalId], p.validFrom)).size) continue;
    const lines = (p.ration as { lines?: { code?: unknown; nameBn?: unknown; asFedKg?: unknown }[] } | null)?.lines ?? [];
    if (lines.some((l) => typeof l.code !== 'string' || !(inLibrary.has(l.code) || isPdProductCode(l.code)))) continue;
    planRations.push({
      animalId: p.animalId as string,
      costBdtPerDay: Number(p.costBdtPerDay),
      lines: lines.filter((l) => typeof l.code === 'string' && (inLibrary.has(l.code) || isPdProductCode(l.code)) && typeof l.asFedKg === 'number').map((l) => ({ code: l.code as string, nameBn: typeof l.nameBn === 'string' ? l.nameBn : String(l.code), asFedKg: l.asFedKg as number })),
    });
  }
  // The farm's saved group mixes are the rations now: an animal that is in a group mix is counted from its mix share, not from an older per-animal ration.
  const groupRations = (await loadGroupRations(customerId)).filter((r) => r.lines.every((l) => inLibrary.has(l.code) || isPdProductCode(l.code)));
  const inGroups = new Set(groupRations.map((r) => r.animalId));
  const rationsUsed: PlanRation[] = [...planRations.filter((r) => !inGroups.has(r.animalId)), ...groupRations];
  const ledger: LedgerFact[] = ledgerRows.map((l) => ({ feedCode: l.stock.feedCode, kind: l.kind as LedgerKind, deltaKg: Number(l.deltaKg), totalTk: num(l.totalTk), occurredOn: isoOf(l.occurredOn) }));
  const marketPrices: Record<string, number> = {};
  for (const m of market) if (m.priceBdtPerKg > 0) marketPrices[m.ingredientCode] = m.priceBdtPerKg;
  const listed = [
    ...list.codes.map((c) => ({ code: c, nameBn: names.get(c) ?? c })),
    ...list.custom.map((c) => ({ code: c.code, nameBn: c.nameBn })),
  ];
  const summary = buildStoreSummary({ today, horizonDays, stock, plans: rationsUsed, ledger, marketPrices, listed });
  return { summary, planRations: rationsUsed, stockRows, names, list };
}

const horizonOf = (request: Request): number => {
  const h = Number(new URL(request.url).searchParams.get('horizon'));
  return (HORIZON_DAYS as readonly number[]).includes(h) ? h : 7;
};

/** GET /api/mobile/feed/store?horizon=7 — the whole dashboard: stock, days left, what to buy, costs. */
export async function handleGetFeedStore(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { summary } = await loadSummary(auth.ctx.customerProfileId, horizonOf(request));
  return jsonOk(summary);
}

const itemSchema = z
  .object({
    feedCode: z.string().min(1).max(96),
    nameBn: z.string().min(1).max(160).optional(),
    priceTkPerKg: z.number().min(0).max(100000).nullable().optional(),
    reorderDays: z.number().int().min(1).max(60).optional(),
    bagKg: z.number().min(0).max(1000).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

/** PUT /api/mobile/feed/store/item — set up one feed: own price, re-order level, bag size. Also puts it on the farm's feed list so rations use it. */
export async function handleSaveFeedStoreItem(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = itemSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const d = p.data;
  const customerId = auth.ctx.customerProfileId;
  const prisma = getPrisma();
  const records = await createPrismaFeedStore().listIngredientRecords();
  const known = new Map(records.map((r) => [r.ingredientCode, r.nameBn]));
  const existing = await prisma.farmFeedStock.findUnique({ where: { customerId_feedCode: { customerId, feedCode: d.feedCode } } });
  const nameBn = known.get(d.feedCode) ?? d.nameBn ?? existing?.nameBn;
  if (!nameBn) return bad('এই খাবারটির নাম দিন');
  const price = d.priceTkPerKg === undefined ? undefined : d.priceTkPerKg === null || d.priceTkPerKg === 0 ? null : d.priceTkPerKg;
  const data = {
    nameBn,
    ...(price !== undefined ? { priceTkPerKg: price } : {}),
    ...(d.reorderDays !== undefined ? { reorderDays: d.reorderDays } : {}),
    ...(d.bagKg !== undefined ? { bagKg: d.bagKg === null || d.bagKg === 0 ? null : d.bagKg } : {}),
    ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
  };
  const saved = await prisma.farmFeedStock.upsert({
    where: { customerId_feedCode: { customerId, feedCode: d.feedCode } },
    create: { customerId, feedCode: d.feedCode, reorderDays: DEFAULT_REORDER_DAYS, ...data },
    update: data,
  });
  // The farmer's own price is what his rations use; a catalogue feed also joins his farm feed list.
  if (d.isActive !== false) await unmarkFeedsRemoved(customerId, [d.feedCode]);
  if (known.has(d.feedCode)) {
    const key = listKey(customerId);
    const row = await prisma.setting.findUnique({ where: { key } });
    let list = addToFarmFeedList(normalizeFarmFeedList((row?.valueJson ?? null) as FarmFeedListInput | null, new Set(known.keys())), [d.feedCode], new Set(known.keys()));
    if (price !== undefined) {
      const prices = { ...list.prices };
      if (price === null) delete prices[d.feedCode];
      else prices[d.feedCode] = price;
      list = { ...list, prices };
    }
    await prisma.setting.upsert({ where: { key }, create: { key, valueJson: list as unknown as Prisma.InputJsonValue }, update: { valueJson: list as unknown as Prisma.InputJsonValue } });
  }
  return jsonOk({ feedCode: saved.feedCode, nameBn: saved.nameBn, priceTkPerKg: num(saved.priceTkPerKg), reorderDays: saved.reorderDays, bagKg: num(saved.bagKg), isActive: saved.isActive, onHandKg: Number(saved.onHandKg) });
}

const ledgerSchema = z
  .object({
    feedCode: z.string().min(1).max(96),
    nameBn: z.string().min(1).max(160).optional(),
    kind: z.enum(LEDGER_KINDS as unknown as [LedgerKind, ...LedgerKind[]]),
    qtyKg: z.number().positive().max(1_000_000).optional(),
    countedKg: z.number().min(0).max(1_000_000).optional(),
    unitPriceTk: z.number().min(0).max(100_000).optional(),
    totalTk: z.number().min(0).max(100_000_000).optional(),
    supplier: z.string().trim().max(120).optional(),
    note: z.string().trim().max(300).optional(),
    date: z.string().optional(),
    idempotencyKey: z.string().min(1).max(80).optional(),
    /** Which farm's accounts a purchase is written to; optional when the owner has one farm. */
    farmId: z.string().min(1).max(100).optional(),
  })
  .strict();

type Tx = Prisma.TransactionClient;

async function applyEntry(
  tx: Tx,
  customerId: string,
  stockId: string,
  entry: { kind: LedgerKind; deltaKg: number; unitPriceTk: number | null; totalTk: number | null; supplier?: string | undefined; note?: string | undefined; date: string; idempotencyKey?: string | undefined },
) {
  const row = await tx.farmFeedLedger.create({
    data: { customerId, stockId, kind: entry.kind, deltaKg: entry.deltaKg, unitPriceTk: entry.unitPriceTk, totalTk: entry.totalTk, supplier: entry.supplier ?? null, note: entry.note ?? null, occurredOn: dateOf(entry.date), idempotencyKey: entry.idempotencyKey ?? null },
  });
  await tx.farmFeedStock.update({ where: { id: stockId }, data: { onHandKg: { increment: entry.deltaKg } } });
  return row;
}

/** POST /api/mobile/feed/store/ledger — buy / use / waste / count one feed. Repeating the same idempotencyKey does nothing twice. */
export async function handleAddFeedLedger(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = ledgerSchema.safeParse(await readJson(request));
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const d = p.data;
  const customerId = auth.ctx.customerProfileId;
  const date = d.date ?? farmToday();
  if (!isIsoDate(date) || date > farmToday()) return bad('তারিখ সঠিক নয় (ভবিষ্যতের তারিখ দেওয়া যায় না)');
  const prisma = getPrisma();
  if (d.idempotencyKey) {
    const dup = await prisma.farmFeedLedger.findUnique({ where: { customerId_idempotencyKey: { customerId, idempotencyKey: d.idempotencyKey } } });
    if (dup) return jsonOk({ id: dup.id, repeated: true });
  }
  const records = await createPrismaFeedStore().listIngredientRecords();
  const known = new Map(records.map((r) => [r.ingredientCode, r.nameBn]));
  try {
    const out = await prisma.$transaction(async (tx) => {
      let stock = await tx.farmFeedStock.findUnique({ where: { customerId_feedCode: { customerId, feedCode: d.feedCode } } });
      if (!stock) {
        const nameBn = known.get(d.feedCode) ?? d.nameBn;
        if (!nameBn) throw new Error('NAME_REQUIRED');
        stock = await tx.farmFeedStock.create({ data: { customerId, feedCode: d.feedCode, nameBn, reorderDays: DEFAULT_REORDER_DAYS } });
      }
      const built = buildLedgerEntry({ kind: d.kind, qtyKg: d.qtyKg, countedKg: d.countedKg, unitPriceTk: d.unitPriceTk, totalTk: d.totalTk }, Number(stock.onHandKg));
      if (!built.ok) throw Object.assign(new Error(built.code), { messageBn: built.messageBn });
      const row = await applyEntry(tx, customerId, stock.id, { kind: d.kind, deltaKg: built.deltaKg, unitPriceTk: built.unitPriceTk, totalTk: built.totalTk, supplier: d.supplier, note: d.note, date, idempotencyKey: d.idempotencyKey });
      // A first purchase with a price gives the feed its price when the farmer has not set one.
      if (d.kind === 'PURCHASE' && built.unitPriceTk !== null && stock.priceTkPerKg === null) await tx.farmFeedStock.update({ where: { id: stock.id }, data: { priceTkPerKg: built.unitPriceTk } });
      // A purchase with a price is also an expense of the farm (one farm only, or the farm named in the request).
      if (d.kind === 'PURCHASE' && built.totalTk !== null && built.totalTk > 0) {
        const farms = await tx.farm.findMany({ where: { customerId, active: true }, select: { id: true } });
        const target = d.farmId ? farms.find((f) => f.id === d.farmId) : farms.length === 1 ? farms[0] : undefined;
        if (target) {
          await tx.farmLedgerEntry.create({
            data: { farmId: target.id, direction: 'EXPENSE', category: 'FEED', amountTk: built.totalTk, occurredOn: dateOf(date), counterparty: d.supplier?.slice(0, 120) ?? null, quantity: d.qtyKg ?? null, unit: d.qtyKg ? 'KG' : null, unitPriceTk: built.unitPriceTk, note: `খাদ্য কেনা: ${stock.nameBn}`.slice(0, 300), recordedByCustomerId: customerId, sourceKey: `feed:${row.id}` },
          });
        }
      }
      const fresh = await tx.farmFeedStock.findUniqueOrThrow({ where: { id: stock.id } });
      return { id: row.id, onHandKg: Number(fresh.onHandKg), deltaKg: built.deltaKg, totalTk: built.totalTk };
    });
    return jsonOk(out);
  } catch (e) {
    const err = e as Error & { messageBn?: string };
    if (err.message === 'NAME_REQUIRED') return bad('এই খাবারটির নাম দিন');
    if (err.messageBn) return jsonError(err.message, err.messageBn, 422);
    throw e;
  }
}

/** GET /api/mobile/feed/store/ledger?feedCode=&limit= — movement history, newest first. */
export async function handleListFeedLedger(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const feedCode = url.searchParams.get('feedCode');
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 60));
  const rows = await getPrisma().farmFeedLedger.findMany({
    where: { customerId: auth.ctx.customerProfileId, ...(feedCode ? { stock: { feedCode } } : {}) },
    include: { stock: { select: { feedCode: true, nameBn: true } } },
    orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }],
    take: limit,
  });
  return jsonOk({
    entries: rows.map((r) => ({ id: r.id, feedCode: r.stock.feedCode, nameBn: r.stock.nameBn, kind: r.kind, deltaKg: Number(r.deltaKg), unitPriceTk: num(r.unitPriceTk), totalTk: num(r.totalTk), supplier: r.supplier, note: r.note, date: isoOf(r.occurredOn), createdAt: r.createdAt.toISOString() })),
  });
}

/** DELETE /api/mobile/feed/store/ledger/:id — undo a wrong entry (refused when it would leave a negative stock). */
export async function handleDeleteFeedLedger(request: Request, id: string): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const customerId = auth.ctx.customerProfileId;
  const prisma = getPrisma();
  const r = await prisma.$transaction(async (tx) => {
    const row = await tx.farmFeedLedger.findFirst({ where: { id, customerId }, include: { stock: true } });
    if (!row) return 'NOT_FOUND' as const;
    const after = Number(row.stock.onHandKg) - Number(row.deltaKg);
    if (after < -1e-9) return 'NEGATIVE' as const;
    await tx.farmFeedLedger.delete({ where: { id } });
    // The farm's expense that came from this purchase is hidden too.
    await tx.farmLedgerEntry.updateMany({ where: { sourceKey: `feed:${id}`, deletedAt: null }, data: { deletedAt: new Date() } });
    await tx.farmFeedStock.update({ where: { id: row.stockId }, data: { onHandKg: Math.max(0, after) } });
    return 'OK' as const;
  });
  if (r === 'NOT_FOUND') return jsonError('NOT_FOUND', 'এন্ট্রিটি পাওয়া যায়নি', 404);
  if (r === 'NEGATIVE') return jsonError('WOULD_GO_NEGATIVE', 'এটি বাতিল করলে মজুত শূন্যের নিচে যাবে — আগে পরের ব্যবহার ঠিক করুন।', 422);
  return jsonOk({ deleted: true });
}

const useTodaySchema = z.object({ date: z.string().optional() }).strict();

/** POST /api/mobile/feed/store/use-today — take the day's feed out of stock as per every animal's ration. Safe to press twice. */
export async function handleUseToday(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const p = useTodaySchema.safeParse((await readJson(request)) ?? {});
  if (!p.success) return bad(p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  const customerId = auth.ctx.customerProfileId;
  const date = p.data.date ?? farmToday();
  if (!isIsoDate(date) || date > farmToday()) return bad('তারিখ সঠিক নয়');
  const { planRations, stockRows } = await loadSummary(customerId, 7);
  const needs = dailyNeeds(planRations);
  const hadNoRation = needs.size === 0;
  const prisma = getPrisma();
  // feedings the farmer already ticked off today have taken their share out of stock: only the rest of the day is left to take
  const tickedRows = await prisma.farmFeedLedger.findMany({ where: { customerId, OR: [
    { idempotencyKey: { startsWith: `slot:${date}:` } },
    { idempotencyKey: { startsWith: 'slot:', contains: `:${date}:` } },
  ] }, select: { deltaKg: true, stock: { select: { feedCode: true } } } });
  const tickedKg = new Map<string, number>();
  for (const r of tickedRows) tickedKg.set(r.stock.feedCode, (tickedKg.get(r.stock.feedCode) ?? 0) - Number(r.deltaKg));
  for (const [code, kg] of await mixCoveredOnDate(customerId, date)) tickedKg.set(code, (tickedKg.get(code) ?? 0) + kg);
  for (const [code, n] of [...needs]) {
    const left = Math.round((n.kgPerDay - (tickedKg.get(code) ?? 0)) * 1000) / 1000;
    if (left <= 0) needs.delete(code);
    else needs.set(code, { ...n, kgPerDay: left });
  }
  const onHand = new Map(stockRows.map((s) => [s.feedCode, Number(s.onHandKg)]));
  const done = await prisma.farmFeedLedger.findMany({ where: { customerId, idempotencyKey: { startsWith: `auto:${date}:` } }, select: { idempotencyKey: true } });
  const already = new Set(done.map((x) => (x.idempotencyKey ?? '').slice(`auto:${date}:`.length)));
  const plan = planDailyUse(needs, onHand, date, already);
  const byCode = new Map(stockRows.map((s) => [s.feedCode, s.id]));
  let recorded = 0;
  const short: { feedCode: string; nameBn: string; shortKg: number }[] = [];
  await prisma.$transaction(async (tx) => {
    for (const u of plan) {
      const stockId = byCode.get(u.feedCode);
      if (u.short) short.push({ feedCode: u.feedCode, nameBn: u.nameBn, shortKg: u.shortKg });
      if (!stockId || u.kg <= 0) continue;
      await applyEntry(tx, customerId, stockId, { kind: 'USE', deltaKg: -u.kg, unitPriceTk: null, totalTk: null, note: 'রেশন অনুযায়ী আজকের খাবার', date, idempotencyKey: u.idempotencyKey });
      recorded += 1;
    }
  });
  return jsonOk({ date, recorded, alreadyDone: already.size, short, noRation: hadNoRation });
}


/**
 * DELETE /api/mobile/feed/store/item?feedCode=… — remove a feed from the farm for good: its store record and ledger, and its place
 * in the farm feed list. Rations that were saved with it are flagged to be worked out again (nothing is recalculated by itself).
 */
export async function handleRemoveFeedStoreItem(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const feedCode = new URL(request.url).searchParams.get('feedCode') ?? '';
  if (!feedCode || feedCode.length > 96) return bad('কোন খাবার মুছবেন তা জানা যায়নি');
  const customerId = auth.ctx.customerProfileId;
  const prisma = getPrisma();
  const records = await createPrismaFeedStore().listIngredientRecords();
  const known = new Set(records.map((r) => r.ingredientCode));
  const [affected] = await Promise.all([
    prisma.feedRationPlan.findMany({ where: { customerId, status: 'ACTIVE', animalId: { not: null } }, select: { ration: true } }),
    prisma.farmFeedStock.deleteMany({ where: { customerId, feedCode } }),
  ]);
  const key = listKey(customerId);
  const row = await prisma.setting.findUnique({ where: { key } });
  const next = removeFromFarmFeedList(normalizeFarmFeedList((row?.valueJson ?? null) as FarmFeedListInput | null, known), [feedCode], known);
  await prisma.setting.upsert({ where: { key }, create: { key, valueJson: next as unknown as Prisma.InputJsonValue }, update: { valueJson: next as unknown as Prisma.InputJsonValue } });
  await markFeedsRemoved(customerId, [feedCode]);
  const usedBy = affected.filter((p) => ((p.ration as { lines?: { code?: unknown }[] } | null)?.lines ?? []).some((l) => l.code === feedCode)).length;
  return jsonOk({ removed: feedCode, rationsToRedo: usedBy });
}
