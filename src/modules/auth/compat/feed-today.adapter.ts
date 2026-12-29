import { z } from 'zod';
import { createHash } from 'node:crypto';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import type { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { createPrismaWeightStore, requireCurrentWeight } from '../../animal-weight/index.js';
import { eligibleFormulaAnimals } from '../../farm-ops/formula-eligibility.js';
import {
  dailyNeeds,
  type LedgerKind,
  type PlanRation,
} from '../../feed-formulation/service/farm-feed-store.js';
import { returnMixForSlot, takeMixForSlot } from './feed-mix.adapter.js';
import { loadMilkCalves } from './milk-calf.adapter.js';
import {
  formulaKey,
  MIX_GROUPS,
  type MixGroup,
} from './section-formula.adapter.js';

/**
 * "Today's feeding" (আজকের খাবার): the saved group mixes cut into the farm's feeding times, per group and per animal,
 * plus the milk calves' milk by feeding, and which feedings the farmer has already ticked off today.
 * Nothing is solved here: it only reads what the farmer set in the section formulas (and the milk-calf plan).
 */
const r1 = (n: number): number => Math.round(n * 10) / 10;
const r2 = (n: number): number => Math.round(n * 100) / 100;

export interface FeedSlot {
  name: string;
  time: string;
  percent: number;
}
/** DRAFT: morning / noon / evening, 40-20-40. The farm can change the names, times and shares. */
export const DEFAULT_SLOTS: FeedSlot[] = [
  { name: 'সকাল', time: '৭টা', percent: 40 },
  { name: 'দুপুর', time: '১২টা', percent: 20 },
  { name: 'বিকেল', time: '৫টা', percent: 40 },
];
const slotsKey = (farmId: string): string => `feed.slots:${farmId}`;
const fedKey = (farmId: string, date: string): string => `feed.fed:${farmId}:${date}`;
/** Bangladesh date (UTC+6) as yyyy-mm-dd. */
const dhakaDate = (now: Date = new Date()): string =>
  new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);

/** Which of n feedings get milk when the calf is fed `feeds` times a day (spread evenly: first, last, middle…). */
export function milkSlotIndexes(feeds: number, n: number): number[] {
  if (feeds <= 0 || n <= 0) return [];
  if (feeds >= n) return Array.from({ length: n }, (_, i) => i);
  if (feeds === 1) return [0];
  return Array.from({ length: feeds }, (_, i) => Math.round((i * (n - 1)) / (feeds - 1)));
}

async function loadSlots(farmId: string): Promise<FeedSlot[]> {
  const row = await getPrisma().setting.findUnique({ where: { key: slotsKey(farmId) } });
  const v = (row?.valueJson as { slots?: FeedSlot[] } | null)?.slots;
  return Array.isArray(v) && v.length >= 1 && v.length <= 6 ? v : DEFAULT_SLOTS;
}

/**
 * What each animal eats per day according to the farm's saved group mixes: its kg of the group mix cut by the mix shares, plus its own
 * grass / straw. The feed store reads these as the farm's rations (so stock, days left and the shopping list follow the mixes).
 * Only animals that are still on the farm and still in the group count.
 */
export async function loadGroupRations(customerId: string, farmId?: string): Promise<PlanRation[]> {
  const prisma = getPrisma();
  const farms = await prisma.farm.findMany({
    where: { customerId, active: true, ...(farmId ? { id: farmId } : {}) },
    select: { id: true },
  });
  if (farms.length === 0) return [];
  const out: PlanRation[] = [];
  for (const farm of farms) {
    const milk = await loadMilkCalves(customerId, farm.id);
    for (const g of Object.keys(MIX_GROUPS) as MixGroup[]) {
      const row = await prisma.setting.findUnique({ where: { key: formulaKey(farm.id, g) } });
      const saved = (row?.valueJson ?? null) as
        | (SavedToday & { tiers?: { tier: string; costPerDayTk?: number }[] })
        | null;
      const f = saved?.formula;
      if (!f?.animals || !f.mix) continue;
      const eligible = await eligibleFormulaAnimals(customerId, farm.id, MIX_GROUPS[g].stages, saved);
      const animals = f.animals.filter(
        (a) => eligible.has(a.animalId) && !(g === 'CALF' && milk.ids.has(a.animalId))
      );
      if (animals.length === 0) continue;
      const cost = saved?.tiers?.find((t) => t.tier === saved.tier)?.costPerDayTk ?? 0;
      for (const a of animals) {
        const conc = f.mix.map((m) => ({
          code: m.code,
          nameBn: m.nameBn,
          asFedKg: ((a.mixKgPerDay ?? 0) * m.sharePercent) / 100,
        }));
        const rough = (a.roughage ?? []).map((r) => ({
          code: r.code,
          nameBn: r.nameBn,
          asFedKg: r.asFedKg,
        }));
        out.push({
          animalId: a.animalId,
          costBdtPerDay: cost / animals.length,
          lines: [...conc, ...rough].filter((l) => l.asFedKg > 0),
        });
      }
    }
  }
  return out;
}

type SavedAnimal = {
  animalId: string;
  label?: string;
  mixKgPerDay?: number;
  roughage?: { code: string; nameBn: string; asFedKg: number }[];
};
type SavedDetail = { animalId: string; stage?: string; weightKg?: number; milkKgPerDay?: number | null };
type SavedToday = {
  savedAt?: string | null;
  tier?: string | null;
  formula?: {
    mix?: { code: string; nameBn: string; sharePercent: number; kgPerDay: number }[];
    mixKgPerDay?: number;
    animals?: SavedAnimal[];
  } | null;
  detail?: SavedDetail[];
  params?: Record<string, unknown>;
};

export async function handleFeedToday(request: Request): Promise<Response> {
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

  const slots = await loadSlots(farm.id);
  const date = dhakaDate();
  const fedRow = await prisma.setting.findUnique({ where: { key: fedKey(farm.id, date) } });
  const fedMap = ((fedRow?.valueJson as { slots?: Record<string, { at: string }> } | null)?.slots ??
    {}) as Record<string, { at: string }>;

  const animals = await prisma.animal.findMany({
    where: {
      ownerId: cid,
      farmId: farm.id,
      deletedAt: null,
      status: 'ACTIVE',
      stage: { not: null },
    },
    select: {
      id: true,
      stage: true,
      name: true,
      tagNumber: true,
      photos: {
        select: { url: true, mediaAssetId: true },
        orderBy: { sortOrder: 'asc' },
        take: 1,
      },
    },
  });
  const milk = await loadMilkCalves(cid, farm.id);
  const weightStore = createPrismaWeightStore();

  const groups = [];
  for (const g of Object.keys(MIX_GROUPS) as MixGroup[]) {
    const stages = MIX_GROUPS[g].stages as readonly string[];
    const inGroup = animals.filter(
      (a) => a.stage !== null && stages.includes(a.stage) && !(g === 'CALF' && milk.ids.has(a.id))
    );
    let row = await prisma.setting.findUnique({ where: { key: formulaKey(farm.id, g) } });
    let saved = (row?.valueJson ?? null) as SavedToday | null;
    let f = saved?.formula ?? null;
    const detail = new Map((saved?.detail ?? []).map((d) => [d.animalId, d]));
    const animalById = new Map(inGroup.map((animal) => [animal.id, animal]));
    const current = await eligibleFormulaAnimals(cid, farm.id, stages, saved);
    const rows = (f?.animals ?? [])
      .filter((a) => current.has(a.animalId))
      .map((a) => {
        const animal = animalById.get(a.animalId);
        const photo = animal?.photos[0];
        const d = detail.get(a.animalId);
        const info = [
          d?.weightKg ? `ওজন ${Math.round(d.weightKg)} কেজি` : null,
          d?.milkKgPerDay ? `দুধ ${r1(d.milkKgPerDay)} লি./দিন` : null,
        ]
          .filter(Boolean)
          .join(' • ');
        return {
          animalId: a.animalId,
          label: a.label ?? a.animalId.slice(-6),
          infoBn: info,
          photoUrl:
            photo?.url ??
            (photo?.mediaAssetId ? `/api/mobile/uploads/${photo.mediaAssetId}` : null),
          mixKgPerDay: r2(a.mixKgPerDay ?? 0),
          roughage: (a.roughage ?? []).map((x) => ({
            code: x.code,
            nameBn: x.nameBn,
            kgPerDay: r2(x.asFedKg),
          })),
        };
      });
    const covered = new Set(rows.map((a) => a.animalId));
    const uncovered: { animalId: string; label: string; messageBn: string }[] = [];
    for (const a of inGroup) {
      if (covered.has(a.id)) continue;
      // Say what is really missing: a weight, or only the group mix itself.
      const weight = await requireCurrentWeight(weightStore, a.id, g === 'FATTENING' ? 'FATTENING' : 'FEED', new Date());
      uncovered.push({
        animalId: a.id,
        label: a.tagNumber ?? a.name ?? a.id.slice(-6),
        messageBn: !weight.ok
          ? weight.messageBn
          : f === null
            ? 'ওজন ঠিক আছে। এই দলের মিশ্রণ এখনো তৈরি হয়নি।'
            : 'প্রাণী বা খাবারের তথ্য বদলেছে। দলের মিশ্রণ নতুন করে হিসাব করুন।',
      });
    }
    groups.push({
      group: g,
      labelBn: MIX_GROUPS[g].labelBn,
      headCount: inGroup.length,
      saved: f !== null,
      tier: saved?.tier ?? null,
      mixKgPerDay: current.size ? r2(f?.mixKgPerDay ?? 0) : 0,
      mix: (f?.mix ?? []).map((m) => ({
        code: m.code,
        nameBn: m.nameBn,
        sharePercent: m.sharePercent,
        kgPerDay: current.size ? r2(m.kgPerDay) : 0,
      })),
      leftOut: Math.max(0, inGroup.length - rows.length),
      animals: rows,
      uncovered,
    });
  }

  const milkCalves = milk.calves.map((c) => {
    const idx = milkSlotIndexes(c.feedsPerDay, slots.length);
    const each = idx.length > 0 ? c.litersPerDay / idx.length : 0;
    return {
      animalId: c.animalId,
      label: c.label,
      photoUrl: c.photoUrl,
      infoBn: `${c.ageDays === null ? 'বয়স জানা নেই' : `বয়স ${c.ageDays} দিন`} • ওজন ${Math.round(c.weightKg)} কেজি${c.weightEstimated ? ' (আনুমানিক)' : ''}`,
      litersPerDay: c.litersPerDay,
      starterKgPerDay: c.starterKgPerDay,
      daysToWean: c.daysToWean,
      litersBySlot: slots.map((_, i) => (idx.includes(i) ? r2(each) : 0)),
    };
  });

  return jsonOk({
    farm,
    date,
    slots: slots.map((s, i) => ({
      index: i,
      name: s.name,
      time: s.time,
      percent: s.percent,
      fed: Boolean(fedMap[String(i)]),
      fedAt: fedMap[String(i)]?.at ?? null,
    })),
    groups,
    milkCalves,
    milkTotals: milk.totals,
  });
}

const slotSchema = z.object({
  name: z.string().trim().min(1).max(20),
  time: z.string().trim().max(20),
  percent: z.number().min(1).max(100),
});
const postSchema = z
  .object({
    farmId: z.string().min(1),
    /** tick a feeding off (or undo it) for today */
    slot: z.number().int().min(0).max(5).optional(),
    fed: z.boolean().optional(),
    /** change the farm's feeding times; the shares must add up to 100 */
    slots: z.array(slotSchema).min(1).max(6).optional(),
  })
  .refine((v) => v.slots !== undefined || (v.slot !== undefined && v.fed !== undefined), {
    message: 'slot+fed বা slots দিন',
  });

export async function handleFeedTodayPost(request: Request): Promise<Response> {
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

  if (d.slots) {
    const total = d.slots.reduce((s, x) => s + x.percent, 0);
    if (Math.abs(total - 100) > 0.5)
      return jsonError(
        'VALIDATION_ERROR',
        `বেলাগুলোর ভাগ মিলে ১০০% হতে হবে (এখন ${Math.round(total)}%)।`,
        422
      );
    const valueJson = {
      slots: d.slots,
      savedAt: new Date().toISOString(),
    } as unknown as Prisma.InputJsonValue;
    await prisma.setting.upsert({
      where: { key: slotsKey(farm.id) },
      create: { key: slotsKey(farm.id), valueJson },
      update: { valueJson },
    });
  }
  let stock: StockMove = { used: [], short: [], mixUsed: [] };
  if (d.slot !== undefined && d.fed !== undefined) {
    const slots = await loadSlots(farm.id);
    if (d.slot >= slots.length) return jsonError('VALIDATION_ERROR', 'এই নামের বেলা নেই।', 422);
    if (d.fed) {
      const [animals, milk] = await Promise.all([
        prisma.animal.findMany({ where: { ownerId: cid, farmId: farm.id, status: 'ACTIVE', deletedAt: null }, select: { id: true, stage: true } }),
        loadMilkCalves(cid, farm.id),
      ]);
      for (const group of Object.keys(MIX_GROUPS) as MixGroup[]) {
        const row = await prisma.setting.findUnique({ where: { key: formulaKey(farm.id, group) } });
        const saved = (row?.valueJson ?? null) as SavedToday | null;
        const stages: readonly string[] = MIX_GROUPS[group].stages;
        const expected = animals.filter((a) => a.stage && stages.includes(a.stage) && !(group === 'CALF' && milk.ids.has(a.id)));
        if (!expected.length) continue;
        const eligible = await eligibleFormulaAnimals(cid, farm.id, stages, saved);
        if (expected.some((a) => !eligible.has(a.id)))
          return jsonError('FORMULA_REVIEW_REQUIRED', 'পরিবর্তিত তথ্য দিয়ে আগে গ্রুপের রেশন পুনরায় হিসাব করুন।', 409, { group });
      }
    }
    const date = dhakaDate();
    const legacy = await prisma.farmFeedLedger.findFirst({ where: { customerId: cid,
      idempotencyKey: { startsWith: `slot:${date}:${d.slot}:` } }, select: { id: true } });
    if (legacy) return jsonError('LEGACY_FEEDING_REVIEW', 'আগের ফিডিং রেকর্ডের মজুত আগে যাচাই করুন।', 409);
    const key = fedKey(farm.id, date);
    const row = await prisma.setting.findUnique({ where: { key } });
    const cur = {
      ...(((row?.valueJson as { slots?: Record<string, { at: string }> } | null)?.slots ??
        {}) as Record<string, { at: string }>),
    };
    const already = Boolean(cur[String(d.slot)]);
    if (d.fed) cur[String(d.slot)] = { at: cur[String(d.slot)]?.at ?? new Date().toISOString() };
    else delete cur[String(d.slot)];
    const valueJson = { slots: cur } as unknown as Prisma.InputJsonValue;
    await prisma.setting.upsert({
      where: { key },
      create: { key, valueJson },
      update: { valueJson },
    });
    // The feeding moves the farm's stock: ticking takes this feeding's feed out (never below zero), un-ticking puts it back. Safe to repeat.
    stock = await moveStockForSlot(
      cid,
      farm.id,
      date,
      d.slot,
      slots[d.slot]!.percent,
      d.fed,
      already
    );
  }
  return jsonOk({ ok: true, stock });
}

const KIND_USE: LedgerKind = 'USE';
const keyHash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 20);
const slotPrefix = (farmId: string, date: string, slot: number) => `slot:${keyHash(farmId)}:${date}:${slot}:`;
const slotKey = (farmId: string, date: string, slot: number, code: string): string =>
  `${slotPrefix(farmId, date, slot)}${keyHash(code)}`;

type StockMove = {
  used: { feedCode: string; nameBn: string; kg: number }[];
  short: { feedCode: string; nameBn: string; shortKg: number }[];
  mixUsed: { group: string; labelBn: string; kg: number; shortKg: number }[];
};

async function moveStockForSlot(
  customerId: string,
  farmId: string,
  date: string,
  slot: number,
  percent: number,
  fed: boolean,
  wasFed: boolean
): Promise<StockMove> {
  const prisma = getPrisma();
  const out: StockMove = { used: [], short: [], mixUsed: [] };
  const prefix = slotPrefix(farmId, date, slot);
  if (!fed) {
    // put back what this feeding took out
    await returnMixForSlot(farmId, date, slot);
    const rows = await prisma.farmFeedLedger.findMany({
      where: { customerId, idempotencyKey: { startsWith: prefix } },
      include: { stock: { select: { id: true } } },
    });
    if (rows.length === 0) return out;
    await prisma.$transaction(async (tx) => {
      for (const r of rows) {
        await tx.farmFeedStock.update({
          where: { id: r.stockId },
          data: { onHandKg: { increment: -Number(r.deltaKg) } },
        });
        await tx.farmFeedLedger.delete({ where: { id: r.id } });
      }
    });
    return out;
  }
  if (wasFed) return out; // ticked twice: nothing more to take out
  const needs = dailyNeeds(await loadGroupRations(customerId, farmId));
  if (needs.size === 0) return out;
  // the made mix goes first: what it covers is not taken from the raw feeds again
  const mix = await takeMixForSlot(customerId, farmId, date, slot, percent);
  out.mixUsed = mix.taken;
  const stockRows = await prisma.farmFeedStock.findMany({
    where: { customerId, feedCode: { in: [...needs.keys()] } },
  });
  const byCode = new Map(stockRows.map((x) => [x.feedCode, x]));
  const done = await prisma.farmFeedLedger.findMany({
    where: { customerId, idempotencyKey: { startsWith: prefix } },
    select: { idempotencyKey: true },
  });
  const doneKeys = new Set(done.map((x) => x.idempotencyKey));
  await prisma.$transaction(async (tx) => {
    for (const n of needs.values()) {
      const want = Math.max(
        0,
        Math.round(((n.kgPerDay * percent) / 100 - (mix.covered.get(n.code) ?? 0)) * 1000) / 1000
      );
      const st = byCode.get(n.code);
      if (!st || want <= 0) continue; // a feed with no stock record is not tracked
      const key = slotKey(farmId, date, slot, n.code);
      if (doneKeys.has(key)) continue;
      const have = Math.max(0, Number(st.onHandKg));
      const kg = Math.round(Math.min(want, have) * 1000) / 1000;
      if (kg + 1e-9 < want)
        out.short.push({
          feedCode: n.code,
          nameBn: n.nameBn,
          shortKg: Math.round((want - kg) * 1000) / 1000,
        });
      if (kg <= 0) continue;
      await tx.farmFeedLedger.create({
        data: {
          customerId,
          stockId: st.id,
          kind: KIND_USE,
          deltaKg: -kg,
          unitPriceTk: null,
          totalTk: null,
          supplier: null,
          note: 'বেলার খাবার দেওয়া হয়েছে',
          occurredOn: new Date(`${date}T00:00:00.000Z`),
          idempotencyKey: key,
        },
      });
      await tx.farmFeedStock.update({
        where: { id: st.id },
        data: { onHandKg: { increment: -kg } },
      });
      out.used.push({ feedCode: n.code, nameBn: n.nameBn, kg });
    }
  });
  return out;
}
