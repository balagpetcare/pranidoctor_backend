import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import type { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { createPrismaWeightStore, gateWeight } from '../../animal-weight/index.js';
import {
  ageDaysFromBirth,
  estimateCalfWeightKg,
  isMilkCalf,
  MILK_CALF_UNDER_KG,
  MILK_CALF_UNDER_MONTHS,
  CALF_BIRTH_WEIGHT_KG,
  CALF_GAIN_KG_PER_DAY,
} from '../../feed-formulation/core/milk-calf.js';
import { computePreWeaning } from '../../feed-formulation/core/preweaning.js';
import { completeCoefficients } from '../../feed-formulation/core/requirement.js';
import { createPrismaFeedStore } from '../../feed-formulation/service/feed-store.prisma.js';

/**
 * Milk-calf section (দুধের বাছুর): calves still on milk + starter. They are kept out of the group's dry-feed mix.
 * AUTO: a CALF-stage animal is a milk calf when younger than 3 months or lighter than 75 kg (core/milk-calf.ts).
 * MANUAL (per animal, saved in the farm's settings): force IN / OUT of the section, fix the milk litres per day, fix the weaning date.
 */
const r1 = (n: number): number => Math.round(n * 10) / 10;
const r2 = (n: number): number => Math.round(n * 100) / 100;
export const milkCalfKey = (farmId: string): string => `feed.milk-calves:${farmId}`;

export interface MilkCalfOverride {
  section?: 'IN' | 'OUT';
  litersPerDay?: number;
  weanDate?: string;
}
type Overrides = Record<string, MilkCalfOverride>;

export interface MilkCalfRow {
  animalId: string;
  label: string;
  photoUrl: string | null;
  ageDays: number | null;
  ageEstimated: boolean;
  weightKg: number;
  weightEstimated: boolean;
  phase: string;
  milkKind: string;
  litersPerDay: number;
  feedsPerDay: number;
  litersPerFeed: number;
  starterKgPerDay: number;
  weanDate: string | null;
  daysToWean: number | null;
  weaningMessageBn: string;
  notesBn: string[];
  mode: 'AUTO' | 'MANUAL';
  override: MilkCalfOverride | null;
}

export interface MilkCalfSection {
  calves: MilkCalfRow[];
  ids: Set<string>;
  totals: { count: number; litersPerDay: number; starterKgPerDay: number };
  rule: {
    underMonths: number;
    underKg: number;
    birthWeightKg: number;
    gainKgPerDay: number;
    earliestWeaningDay: number | null;
    usualWeaningDay: number | null;
  };
}

export async function loadMilkCalves(cid: string, farmId: string): Promise<MilkCalfSection> {
  const prisma = getPrisma();
  const animals = await prisma.animal.findMany({
    where: { ownerId: cid, farmId, deletedAt: null, status: 'ACTIVE', stage: 'CALF' },
    orderBy: { createdAt: 'asc' },
    take: 300,
    select: {
      id: true,
      name: true,
      tagNumber: true,
      dateOfBirth: true,
      photos: {
        select: { url: true, mediaAssetId: true },
        orderBy: { sortOrder: 'asc' },
        take: 1,
      },
    },
  });
  const row = await prisma.setting.findUnique({ where: { key: milkCalfKey(farmId) } });
  const overrides = ((row?.valueJson as { overrides?: Overrides } | null)?.overrides ??
    {}) as Overrides;
  const feed = createPrismaFeedStore();
  const stored = await feed.getActiveCoefficients();
  const coef = stored ? completeCoefficients(stored) : null;
  const weights = createPrismaWeightStore();
  const now = new Date();
  const calves: MilkCalfRow[] = [];
  for (const a of animals) {
    const ov = overrides[a.id] ?? null;
    if (ov?.section === 'OUT') continue;
    const ageDays = ageDaysFromBirth(a.dateOfBirth, now);
    const gate = await gateWeight(weights, cid, a.id, 'FEED', now);
    const knownKg = gate.ok ? gate.weight.kg : null;
    if (ov?.section !== 'IN' && !isMilkCalf({ ageDays, weightKg: knownKg })) continue;
    const weightEstimated = knownKg === null;
    const ageEstimated = ageDays === null;
    const ageUsed =
      ageDays ??
      (knownKg !== null
        ? Math.max(0, Math.round((knownKg - CALF_BIRTH_WEIGHT_KG) / CALF_GAIN_KG_PER_DAY))
        : 60);
    const kg = knownKg ?? estimateCalfWeightKg(ageUsed);
    const label = a.tagNumber ?? a.name ?? a.id.slice(-6);
    let plan: ReturnType<typeof computePreWeaning> | null = null;
    try {
      if (coef)
        plan = computePreWeaning(
          {
            ageDays: Math.min(180, Math.max(0, ageUsed)),
            bodyWeightKg: Math.min(150, Math.max(10, kg)),
          },
          coef
        );
    } catch {
      plan = null;
    }
    let liters = plan?.milk.litersPerDay ?? 0;
    let feeds = plan?.milk.feedsPerDay ?? 0;
    const notes: string[] = [...(plan?.notes ?? []), ...(plan?.warnings ?? [])];
    if (weightEstimated)
      notes.push('ওজন লেখা নেই — বয়স থেকে আনুমানিক ধরা হয়েছে। ওজন যোগ করলে হিসাব ঠিক হবে।');
    if (ageEstimated) notes.push('জন্মতারিখ নেই — ওজন থেকে বয়স আন্দাজ করা হয়েছে।');
    if (ov?.litersPerDay !== undefined) {
      liters = ov.litersPerDay;
      if (feeds === 0 && liters > 0) feeds = 2;
    }
    let weanDate: string | null = null;
    let daysToWean: number | null = plan?.weaning.daysToUsualDay ?? null;
    if (a.dateOfBirth && plan)
      weanDate = new Date(a.dateOfBirth.getTime() + plan.weaning.usualDay * 86_400_000)
        .toISOString()
        .slice(0, 10);
    if (ov?.weanDate) {
      weanDate = ov.weanDate;
      daysToWean = Math.max(
        0,
        Math.ceil((new Date(`${ov.weanDate}T00:00:00Z`).getTime() - now.getTime()) / 86_400_000)
      );
      if (daysToWean === 0) liters = 0;
    }
    calves.push({
      animalId: a.id,
      label,
      photoUrl:
        a.photos[0]?.url ??
        (a.photos[0]?.mediaAssetId ? `/api/mobile/uploads/${a.photos[0].mediaAssetId}` : null),
      ageDays,
      ageEstimated,
      weightKg: r1(kg),
      weightEstimated,
      phase: plan?.phase ?? 'UNKNOWN',
      milkKind: plan?.milk.kind ?? 'NONE',
      litersPerDay: r2(liters),
      feedsPerDay: feeds,
      litersPerFeed: feeds > 0 ? r2(liters / feeds) : 0,
      starterKgPerDay: plan ? r2(plan.starter.asFedKgPerDay) : 0,
      weanDate,
      daysToWean,
      weaningMessageBn: plan?.weaning.message ?? '',
      notesBn: notes,
      mode: ov && (ov.section || ov.litersPerDay !== undefined || ov.weanDate) ? 'MANUAL' : 'AUTO',
      override: ov,
    });
  }
  const totals = {
    count: calves.length,
    litersPerDay: r2(calves.reduce((s, c) => s + c.litersPerDay, 0)),
    starterKgPerDay: r2(calves.reduce((s, c) => s + c.starterKgPerDay, 0)),
  };
  return {
    calves,
    ids: new Set(calves.map((c) => c.animalId)),
    totals,
    rule: {
      underMonths: MILK_CALF_UNDER_MONTHS,
      underKg: MILK_CALF_UNDER_KG,
      birthWeightKg: CALF_BIRTH_WEIGHT_KG,
      gainKgPerDay: CALF_GAIN_KG_PER_DAY,
      earliestWeaningDay: coef?.preWeaning.weaningDayMin ?? null,
      usualWeaningDay: coef?.preWeaning.weaningDayDefault ?? null,
    },
  };
}

/** Animals forced OUT of the section by hand: they stay in the dry-feed group even when young / light. */
export async function milkCalfOutIds(farmId: string): Promise<Set<string>> {
  const row = await getPrisma().setting.findUnique({ where: { key: milkCalfKey(farmId) } });
  const o = ((row?.valueJson as { overrides?: Overrides } | null)?.overrides ?? {}) as Overrides;
  return new Set(
    Object.entries(o)
      .filter(([, v]) => v.section === 'OUT')
      .map(([k]) => k)
  );
}

export async function handleMilkCalves(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const cid = auth.ctx.customerProfileId;
  const farmId = new URL(request.url).searchParams.get('farmId');
  if (!farmId) return jsonError('VALIDATION_ERROR', 'farmId দিন', 422);
  const farm = await getPrisma().farm.findFirst({
    where: { id: farmId, customerId: cid, active: true },
    select: { id: true, name: true },
  });
  if (!farm) return jsonError('FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।', 404);
  const s = await loadMilkCalves(cid, farm.id);
  // calves of the farm that are NOT in the section (so the owner can move one in by hand)
  const others = await getPrisma().animal.findMany({
    where: {
      ownerId: cid,
      farmId: farm.id,
      deletedAt: null,
      status: 'ACTIVE',
      stage: 'CALF',
      id: { notIn: [...s.ids] },
    },
    select: { id: true, name: true, tagNumber: true },
  });
  return jsonOk({
    farm,
    calves: s.calves,
    totals: s.totals,
    rule: s.rule,
    otherCalves: others.map((a) => ({
      animalId: a.id,
      label: a.tagNumber ?? a.name ?? a.id.slice(-6),
    })),
  });
}

const setSchema = z.object({
  farmId: z.string().min(1),
  animalId: z.string().min(1),
  section: z.enum(['AUTO', 'IN', 'OUT']).optional(),
  litersPerDay: z.number().min(0).max(12).nullable().optional(),
  weanDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

/** Manual setup for one calf. section AUTO + null litres + null date = back to automatic. */
export async function handleSetMilkCalf(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be JSON', 400);
  }
  const p = setSchema.safeParse(json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'সঠিক তথ্য দিন', 422, p.error.flatten());
  const d = p.data;
  const cid = auth.ctx.customerProfileId;
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({
    where: { id: d.animalId, ownerId: cid, farmId: d.farmId, deletedAt: null, stage: 'CALF' },
    select: { id: true },
  });
  if (!animal) return jsonError('ANIMAL_NOT_FOUND', 'বাছুরটি পাওয়া যায়নি।', 404);
  const key = milkCalfKey(d.farmId);
  const row = await prisma.setting.findUnique({ where: { key } });
  const overrides = {
    ...(((row?.valueJson as { overrides?: Overrides } | null)?.overrides ?? {}) as Overrides),
  };
  const cur: MilkCalfOverride = { ...(overrides[d.animalId] ?? {}) };
  if (d.section !== undefined) {
    if (d.section === 'AUTO') delete cur.section;
    else cur.section = d.section;
  }
  if (d.litersPerDay !== undefined) {
    if (d.litersPerDay === null) delete cur.litersPerDay;
    else cur.litersPerDay = d.litersPerDay;
  }
  if (d.weanDate !== undefined) {
    if (d.weanDate === null) delete cur.weanDate;
    else cur.weanDate = d.weanDate;
  }
  if (Object.keys(cur).length === 0) delete overrides[d.animalId];
  else overrides[d.animalId] = cur;
  const valueJson = {
    overrides,
    savedAt: new Date().toISOString(),
  } as unknown as Prisma.InputJsonValue;
  await prisma.setting.upsert({
    where: { key },
    create: { key, valueJson },
    update: { valueJson },
  });
  const s = await loadMilkCalves(cid, d.farmId);
  return jsonOk({ calves: s.calves, totals: s.totals, rule: s.rule });
}
