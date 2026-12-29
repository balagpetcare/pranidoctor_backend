import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import type { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { eligibleFormulaAnimals } from '../../farm-ops/formula-eligibility.js';
import { loadFeedPrices } from '../../feed-formulation/service/feed-price.service.js';
import { loadMilkCalves } from './milk-calf.adapter.js';
import { formulaKey, MIX_GROUPS, type MixGroup } from './section-formula.adapter.js';

/**
 * "Mix production" (মিশ্রণ তৈরি): the concentrate mix of each group is made in batches (50 / 100 / 200 / 500 kg …) from the raw feeds in the
 * farm's store. Making a batch takes the raw feeds out of stock and puts the made mix into the group's "prepared mix" stock; feeding then
 * takes the mix out of that stock. The prepared-mix stock lives in one setting per farm (feed.mix-stock:<farmId>); raw feeds stay in FarmFeedStock.
 */
const r1 = (n: number): number => Math.round(n * 10) / 10;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const dhakaDate = (now: Date = new Date()): string =>
  new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
const mixKey = (farmId: string): string => `feed.mix-stock:${farmId}`;

/** DRAFT: batch sizes offered in the app. */
export const BATCH_SIZES_KG = [50, 100, 200, 500] as const;
/** DRAFT: a mix that lasts fewer days than this is "make now" (red); fewer than the week's need is yellow. */
export const MIX_RED_DAYS = 3;
export const MIX_WEEK_DAYS = 7;

export interface MixBatch {
  id: string;
  group: MixGroup;
  kg: number;
  date: string;
  at: string;
  ingredients: { code: string; nameBn: string; kg: number }[];
  costTk: number | null;
  /** the group's mix per day when it was made (days it lasts = kg / this) */
  perDayKg?: number;
}
/** A batch the farmer decided to make but has not made yet (waiting for raw feeds to be bought). One per group. */
export interface MixPlan {
  id: string;
  group: MixGroup;
  kg: number;
  date: string;
  at: string;
}
interface MixStock {
  kg: Partial<Record<MixGroup, number>>;
  /** mix taken by feedings: "<date>:<slot>" -> group -> kg (kept 4 days so a tick can be undone) */
  used: Record<string, Partial<Record<MixGroup, number>>>;
  batches: MixBatch[];
  plans: MixPlan[];
}

export async function readMixStock(farmId: string): Promise<MixStock> {
  const row = await getPrisma().setting.findUnique({ where: { key: mixKey(farmId) } });
  const v = (row?.valueJson ?? {}) as Partial<MixStock>;
  return {
    kg: v.kg ?? {},
    used: v.used ?? {},
    batches: Array.isArray(v.batches) ? v.batches : [],
    plans: Array.isArray(v.plans) ? v.plans : [],
  };
}
async function writeMixStock(farmId: string, s: MixStock): Promise<void> {
  const valueJson = s as unknown as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({
    where: { key: mixKey(farmId) },
    create: { key: mixKey(farmId), valueJson },
    update: { valueJson },
  });
}

type SavedAnimal = { animalId: string; mixKgPerDay?: number };
type SavedGroup = {
  savedAt?: string | null;
  detail?: { animalId: string; stage?: string }[];
  formula?: {
    mix?: { code: string; nameBn: string; sharePercent: number }[];
    animals?: SavedAnimal[];
  } | null;
};
export interface GroupMix {
  group: MixGroup;
  labelBn: string;
  headCount: number;
  /** the group's mix per day for the animals that are still in it */
  mixKgPerDay: number;
  recipe: { code: string; nameBn: string; sharePercent: number }[];
}

/** The farm's saved group mixes: recipe and today's kg per day for the animals still on the farm and in the group. */
export async function loadGroupMixes(customerId: string, farmId: string): Promise<GroupMix[]> {
  const prisma = getPrisma();
  const milk = await loadMilkCalves(customerId, farmId);
  const out: GroupMix[] = [];
  for (const g of Object.keys(MIX_GROUPS) as MixGroup[]) {
    const row = await prisma.setting.findUnique({ where: { key: formulaKey(farmId, g) } });
    const saved = (row?.valueJson ?? null) as SavedGroup | null;
    const f = saved?.formula;
    if (!f?.mix || !f.animals) continue;
    const active = await eligibleFormulaAnimals(customerId, farmId, MIX_GROUPS[g].stages, saved);
    const animals = f.animals.filter(
      (a) => active.has(a.animalId) && !(g === 'CALF' && milk.ids.has(a.animalId))
    );
    if (animals.length === 0) continue;
    out.push({
      group: g,
      labelBn: MIX_GROUPS[g].labelBn,
      headCount: animals.length,
      mixKgPerDay: r3(animals.reduce((s, a) => s + (a.mixKgPerDay ?? 0), 0)),
      recipe: f.mix.map((m) => ({ code: m.code, nameBn: m.nameBn, sharePercent: m.sharePercent })),
    });
  }
  return out;
}

/**
 * A feeding takes the prepared mix out of stock (never below zero). Returns, per raw feed, the kg already covered by the made mix
 * (so the caller takes only the rest from the raw stock), and what was taken per group. Repeating the same feeding does nothing.
 */
export async function takeMixForSlot(
  customerId: string,
  farmId: string,
  date: string,
  slot: number,
  percent: number
): Promise<{
  covered: Map<string, number>;
  taken: { group: MixGroup; labelBn: string; kg: number; shortKg: number }[];
}> {
  const covered = new Map<string, number>();
  const taken: { group: MixGroup; labelBn: string; kg: number; shortKg: number }[] = [];
  const stock = await readMixStock(farmId);
  const key = `${date}:${slot}`;
  if (stock.used[key]) return { covered, taken };
  const mixes = await loadGroupMixes(customerId, farmId);
  const usedNow: Partial<Record<MixGroup, number>> = {};
  for (const m of mixes) {
    const want = r3((m.mixKgPerDay * percent) / 100);
    const have = Math.max(0, stock.kg[m.group] ?? 0);
    const kg = r3(Math.min(want, have));
    if (want > 0 && kg > 0)
      taken.push({ group: m.group, labelBn: m.labelBn, kg, shortKg: r3(want - kg) });
    if (kg <= 0) continue;
    stock.kg[m.group] = r3(have - kg);
    usedNow[m.group] = kg;
    for (const r of m.recipe)
      covered.set(r.code, r3((covered.get(r.code) ?? 0) + (kg * r.sharePercent) / 100));
  }
  stock.used[key] = usedNow;
  const cutoff = new Date(Date.parse(`${date}T00:00:00Z`) - 4 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  for (const k of Object.keys(stock.used)) if (k.slice(0, 10) < cutoff) delete stock.used[k];
  await writeMixStock(farmId, stock);
  return { covered, taken };
}

/** Un-ticking a feeding puts the mix it took back. */
export async function returnMixForSlot(farmId: string, date: string, slot: number): Promise<void> {
  const stock = await readMixStock(farmId);
  const key = `${date}:${slot}`;
  const u = stock.used[key];
  if (!u) return;
  for (const g of Object.keys(u) as MixGroup[]) stock.kg[g] = r3((stock.kg[g] ?? 0) + (u[g] ?? 0));
  delete stock.used[key];
  await writeMixStock(farmId, stock);
}

const batchSize = (toMake: number): number =>
  toMake <= 0
    ? 0
    : (BATCH_SIZES_KG.find((b) => b >= toMake) ?? BATCH_SIZES_KG[BATCH_SIZES_KG.length - 1]!);

export async function handleFeedMix(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const cid = auth.ctx.customerProfileId;
  const farmId = new URL(request.url).searchParams.get('farmId');
  if (!farmId) return jsonError('VALIDATION_ERROR', 'farmId দিন', 422);
  const prisma = getPrisma();
  const farm = await prisma.farm.findFirst({
    where: { id: farmId, customerId: cid, active: true },
    select: { id: true, name: true },
  });
  if (!farm) return jsonError('FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।', 404);

  const mixes = await loadGroupMixes(cid, farm.id);
  const stock = await readMixStock(farm.id);
  const codes = [...new Set(mixes.flatMap((m) => m.recipe.map((r) => r.code)))];
  const raws = await prisma.farmFeedStock.findMany({
    where: { customerId: cid, feedCode: { in: codes } },
  });
  const rawBy = new Map(raws.map((x) => [x.feedCode, x]));
  const prices = await loadFeedPrices(cid, codes);

  const groups = [];
  for (const g of Object.keys(MIX_GROUPS) as MixGroup[]) {
    const m = mixes.find((x) => x.group === g);
    const prepared = r3(Math.max(0, stock.kg[g] ?? 0));
    if (!m) {
      groups.push({
        group: g,
        labelBn: MIX_GROUPS[g].labelBn,
        saved: false,
        headCount: 0,
        preparedKg: prepared,
      });
      continue;
    }
    const perDay = m.mixKgPerDay;
    const daysLeft = perDay > 0 ? r1(prepared / perDay) : null;
    const weekNeed = r1(perDay * MIX_WEEK_DAYS);
    const toMake = Math.max(0, r1(weekNeed - prepared));
    const status =
      perDay <= 0
        ? 'NONE'
        : prepared / perDay < MIX_RED_DAYS
          ? 'RED'
          : prepared / perDay < MIX_WEEK_DAYS
            ? 'YELLOW'
            : 'GREEN';
    groups.push({
      group: g,
      labelBn: m.labelBn,
      saved: true,
      headCount: m.headCount,
      preparedKg: prepared,
      mixKgPerDay: r1(perDay),
      weekNeedKg: weekNeed,
      toMakeKg: toMake,
      suggestedBatchKg: batchSize(toMake),
      daysLeft,
      status,
      recipe: m.recipe.map((r) => {
        const s = rawBy.get(r.code);
        return {
          code: r.code,
          nameBn: r.nameBn,
          sharePercent: r.sharePercent,
          onHandKg: s ? Math.max(0, Number(s.onHandKg)) : 0,
          priceTkPerKg: prices.get(r.code)?.price ?? null,
          priceSource: prices.get(r.code)?.source ?? null,
          bagKg: s?.bagKg ? Number(s.bagKg) : null,
          tracked: Boolean(s),
        };
      }),
    });
  }
  const names = new Map(mixes.map((m) => [m.group, m.labelBn]));
  const perDayOf = new Map(mixes.map((m) => [m.group, m.mixKgPerDay]));
  const plans = stock.plans
    .map((pl) => {
      const m = mixes.find((x) => x.group === pl.group);
      if (!m) return null;
      const ingredients = m.recipe.map((r) => {
        const needKg = r3((pl.kg * r.sharePercent) / 100);
        const onHandKg = Math.max(0, Number(rawBy.get(r.code)?.onHandKg ?? 0));
        return {
          code: r.code,
          nameBn: r.nameBn,
          needKg,
          onHandKg,
          shortKg: Math.max(0, r3(needKg - onHandKg)),
          priceTkPerKg: prices.get(r.code)?.price ?? null,
          priceSource: prices.get(r.code)?.source ?? null,
        };
      });
      const shortCount = ingredients.filter((i) => i.shortKg > 1e-9).length;
      const perDay = m.mixKgPerDay;
      return {
        ...pl,
        labelBn: m.labelBn,
        days: perDay > 0 ? r1(pl.kg / perDay) : null,
        ingredients,
        shortCount,
        ready: shortCount === 0,
      };
    })
    .filter((x) => x !== null);
  return jsonOk({
    farm,
    batchSizes: BATCH_SIZES_KG,
    groups,
    plans,
    batches: [...stock.batches].reverse().map((b) => {
      const pd = b.perDayKg ?? perDayOf.get(b.group) ?? 0;
      return {
        ...b,
        labelBn: names.get(b.group) ?? MIX_GROUPS[b.group]?.labelBn ?? b.group,
        days: pd > 0 ? r1(b.kg / pd) : null,
      };
    }),
  });
}

const makeSchema = z.object({
  farmId: z.string().min(1),
  action: z.literal('make'),
  group: z.enum(Object.keys(MIX_GROUPS) as [MixGroup, ...MixGroup[]]),
  batchKg: z.number().min(5).max(5000),
});
const undoSchema = z.object({
  farmId: z.string().min(1),
  action: z.literal('undo'),
  batchId: z.string().min(1).max(40),
});
const planSchema = z.object({
  farmId: z.string().min(1),
  action: z.literal('plan'),
  group: z.enum(Object.keys(MIX_GROUPS) as [MixGroup, ...MixGroup[]]),
  batchKg: z.number().min(5).max(5000),
});
const cancelPlanSchema = z.object({
  farmId: z.string().min(1),
  action: z.literal('cancelPlan'),
  planId: z.string().min(1).max(40),
});
const postSchema = z.discriminatedUnion('action', [
  makeSchema,
  undoSchema,
  planSchema,
  cancelPlanSchema,
]);

export async function handleFeedMixPost(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be JSON', 400);
  }
  const p = postSchema.safeParse(json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'সঠিক তথ্য দিন', 422, p.error.flatten());
  const d = p.data;
  const cid = auth.ctx.customerProfileId;
  const prisma = getPrisma();
  const farm = await prisma.farm.findFirst({
    where: { id: d.farmId, customerId: cid, active: true },
    select: { id: true },
  });
  if (!farm) return jsonError('FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।', 404);
  const date = dhakaDate();
  const stock = await readMixStock(farm.id);

  if (d.action === 'plan') {
    // one waiting batch per group: a new decision replaces the old one
    const plan: MixPlan = {
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      group: d.group,
      kg: d.batchKg,
      date,
      at: new Date().toISOString(),
    };
    stock.plans = [...stock.plans.filter((x) => x.group !== d.group), plan];
    await writeMixStock(farm.id, stock);
    return jsonOk({ ok: true, plan });
  }
  if (d.action === 'cancelPlan') {
    stock.plans = stock.plans.filter((x) => x.id !== d.planId);
    await writeMixStock(farm.id, stock);
    return jsonOk({ ok: true });
  }

  if (d.action === 'undo') {
    const b = stock.batches.find((x) => x.id === d.batchId);
    if (!b) return jsonError('NOT_FOUND', 'ব্যাচটি পাওয়া যায়নি।', 404);
    if ((stock.kg[b.group] ?? 0) + 1e-9 < b.kg)
      return jsonError(
        'MIX_ALREADY_USED',
        'এই ব্যাচের মিশ্রণের কিছু অংশ খাওয়ানো হয়ে গেছে, তাই বাতিল করা যাবে না।',
        422
      );
    await prisma.$transaction(async (tx) => {
      const rows = await tx.farmFeedLedger.findMany({
        where: { customerId: cid, idempotencyKey: { startsWith: `mix:${b.id}:` } },
      });
      for (const r of rows) {
        await tx.farmFeedStock.update({
          where: { id: r.stockId },
          data: { onHandKg: { increment: -Number(r.deltaKg) } },
        });
        await tx.farmFeedLedger.delete({ where: { id: r.id } });
      }
    });
    stock.kg[b.group] = r3(Math.max(0, (stock.kg[b.group] ?? 0) - b.kg));
    stock.batches = stock.batches.filter((x) => x.id !== b.id);
    await writeMixStock(farm.id, stock);
    return jsonOk({ ok: true, undone: b.id });
  }

  const mixes = await loadGroupMixes(cid, farm.id);
  const m = mixes.find((x) => x.group === d.group);
  if (!m) return jsonError('MIX_NOT_SET', 'আগে এই দলের খাবারের মিশ্রণ ঠিক করুন।', 422);
  const need = m.recipe.map((r) => ({ ...r, kg: r3((d.batchKg * r.sharePercent) / 100) }));
  const raws = await prisma.farmFeedStock.findMany({
    where: { customerId: cid, feedCode: { in: need.map((n) => n.code) } },
  });
  const rawBy = new Map(raws.map((x) => [x.feedCode, x]));
  const short = need
    .map((n) => ({
      feedCode: n.code,
      nameBn: n.nameBn,
      needKg: n.kg,
      haveKg: Math.max(0, Number(rawBy.get(n.code)?.onHandKg ?? 0)),
    }))
    .filter((s) => s.haveKg + 1e-9 < s.needKg)
    .map((s) => ({ ...s, shortKg: r3(s.needKg - s.haveKg) }));
  if (short.length > 0) {
    return jsonError(
      'RAW_STOCK_SHORT',
      `মজুদ কম: ${short.map((s) => `${s.nameBn} ${r1(s.shortKg)} কেজি`).join(', ')}। আগে কিনে মজুদে লিখুন, অথবা ছোট ব্যাচ বানান।`,
      422,
      { short }
    );
  }
  const prices = await loadFeedPrices(
    cid,
    need.map((n) => n.code)
  );
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let cost = 0;
  let costKnown = true;
  await prisma.$transaction(async (tx) => {
    for (const n of need) {
      const st = rawBy.get(n.code)!;
      if (n.kg <= 0) continue;
      await tx.farmFeedLedger.create({
        data: {
          customerId: cid,
          stockId: st.id,
          kind: 'USE',
          deltaKg: -n.kg,
          unitPriceTk: null,
          totalTk: null,
          supplier: null,
          note: `মিশ্রণ বানানো (${m.labelBn}, ${d.batchKg} কেজি)`.slice(0, 300),
          occurredOn: new Date(`${date}T00:00:00.000Z`),
          idempotencyKey: `mix:${id}:${n.code.slice(0, 50)}`,
        },
      });
      await tx.farmFeedStock.update({
        where: { id: st.id },
        data: { onHandKg: { increment: -n.kg } },
      });
      const pr = prices.get(n.code);
      if (pr) cost += n.kg * pr.price;
      else costKnown = false;
    }
  });
  const batch: MixBatch = {
    id,
    group: d.group,
    kg: d.batchKg,
    date,
    at: new Date().toISOString(),
    ingredients: need.map((n) => ({ code: n.code, nameBn: n.nameBn, kg: n.kg })),
    costTk: costKnown ? Math.round(cost) : null,
    perDayKg: m.mixKgPerDay,
  };
  stock.kg[d.group] = r3((stock.kg[d.group] ?? 0) + d.batchKg);
  stock.batches = [...stock.batches, batch].slice(-60);
  stock.plans = stock.plans.filter((x) => x.group !== d.group);
  await writeMixStock(farm.id, stock);
  return jsonOk({ ok: true, batch, preparedKg: stock.kg[d.group] });
}

/** Raw feed kg that the made mix already covered in the day's feedings (so "use today's feed" does not take it from the raw stock a second time). */
export async function mixCoveredOnDate(
  customerId: string,
  date: string
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const farms = await getPrisma().farm.findMany({
    where: { customerId, active: true },
    select: { id: true },
  });
  for (const f of farms) {
    const stock = await readMixStock(f.id);
    const keys = Object.keys(stock.used).filter((k) => k.startsWith(`${date}:`));
    if (keys.length === 0) continue;
    const mixes = await loadGroupMixes(customerId, f.id);
    for (const k of keys) {
      for (const m of mixes) {
        const kg = stock.used[k]?.[m.group] ?? 0;
        if (kg <= 0) continue;
        for (const r of m.recipe)
          out.set(r.code, r3((out.get(r.code) ?? 0) + (kg * r.sharePercent) / 100));
      }
    }
  }
  return out;
}
