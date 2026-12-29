import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { loadReproductiveStates } from '../../farm-ops/reproduction.service.js';
import { eligibleFormulaAnimals } from '../../farm-ops/formula-eligibility.js';
import { createPrismaWeightStore, gateWeight, type WeightStore } from '../../animal-weight/index.js';
import {
  buildBatchChart,
  buildGroupFormula,
  GROUP_MIX_DRAFT,
  type GroupAnimalInput,
  type GroupFormula,
} from '../../feed-formulation/core/group-mix.js';
import { classifyIngredient } from '../../feed-formulation/core/adapter.js';
import { DEFAULT_PD_CATALOG } from '../../feed-formulation/core/pd-products.js';
import type { FeedingPurpose } from '../../feed-formulation/core/requirement.js';
import { loadMilkCalves } from './milk-calf.adapter.js';
import { loadFarmLibrary } from '../../feed-formulation/service/farm-library.js';
import { createPrismaFeedStore } from '../../feed-formulation/service/feed-store.prisma.js';
import { loadFeedPrices } from '../../feed-formulation/service/feed-price.service.js';
import {
  analyzeFarmRation,
  generateRationOptions,
  type RationRequestInput,
} from '../../feed-formulation/service/feed-formulation.service.js';

/** Production stage of an animal (Animal.stage) -> the feeding purpose the ration engine understands. */
const STAGE_PURPOSE: Record<string, FeedingPurpose> = {
  DAIRY_MILKING: 'DAIRY',
  DRY: 'DRY_OPEN',
  CLOSE_UP: 'DRY_PREGNANT',
  HEIFER: 'HEIFER',
  CALF: 'CALF',
  GROWING: 'GROWING',
  FATTENING: 'FATTENING',
};

/**
 * Three common mixes per farm section (decided with the farm owner):
 *  - CALF: calf starter.
 *  - FATTENING: its own mix (the fattening section is a different feeding system).
 *  - DAIRY: one mix for milking cows AND for dry / close-up (pregnant) cows and heifers; only the kg per animal differs.
 */
export const MIX_GROUPS = {
  CALF: { labelBn: 'বাছুর', stages: ['CALF'] },
  HEIFER: { labelBn: 'বকনা', stages: ['HEIFER'] },
  GROWING: { labelBn: 'বাড়ন্ত এঁড়ে', stages: ['GROWING'] },
  FATTENING: { labelBn: 'মোটাতাজা', stages: ['FATTENING'] },
  DAIRY: { labelBn: 'দুধের ও গাভিন গাই', stages: ['DAIRY_MILKING', 'DRY', 'CLOSE_UP'] },
} as const;
export type MixGroup = keyof typeof MIX_GROUPS;
const isGroup = (v: string): v is MixGroup => v in MIX_GROUPS;
/** Animal stage -> the mix group it eats from. */
const groupOfStage = (stage: string): MixGroup | null =>
  (Object.keys(MIX_GROUPS) as MixGroup[]).find((g) =>
    (MIX_GROUPS[g].stages as readonly string[]).includes(stage)
  ) ?? null;

/** DRAFT: one request works out at most this many animals. Animals alike in weight and milk share one optimisation. */
const MAX_ANIMALS = 300;
/** Default tier for a section mix (the farmer no longer chooses). */
const DEFAULT_TIER = 'BALANCED' as const;
const TIERS = ['ECONOMY', 'BALANCED', 'HIGH'] as const;
type Tier = (typeof TIERS)[number];
const TIER_BN: Record<Tier, string> = {
  ECONOMY: 'কম খরচের',
  BALANCED: 'মাঝারি',
  HIGH: 'বেশি পুষ্টির',
};
const NUTRIENT_BN: Record<string, { nameBn: string; unit: string }> = {
  me: { nameBn: 'এনার্জি (ME)', unit: 'MJ/কেজি ডিএম' },
  tdn: { nameBn: 'টিডিএন', unit: '% ডিএম' },
  cp: { nameBn: 'প্রোটিন (CP)', unit: '% ডিএম' },
  ndf: { nameBn: 'আঁশ (NDF)', unit: '% ডিএম' },
  ca: { nameBn: 'ক্যালসিয়াম', unit: '% ডিএম' },
  p: { nameBn: 'ফসফরাস', unit: '% ডিএম' },
};
type RationOptions = Extract<Awaited<ReturnType<typeof generateRationOptions>>, { ok: true }>;
const r2 = (n: number, d = 2): number => Math.round(n * 10 ** d) / 10 ** d;
/** Milk of a cow = her average over this many recent days (days with a record). */
const MILK_DAYS = 7;
/** DRAFT (vet to verify): milk assumed for a milking cow with no record when no cow of the group has one either, kg/day. */
const DEFAULT_MILK_KG = 8;

/** Why an animal cannot be put into its group's mix yet (the app leads the farmer to that page). */
export type ReadinessAction = 'WEIGH' | 'PREGNANCY' | 'STAGE';
export type AnimalReadiness =
  | { ok: true; purpose: FeedingPurpose; weightKg: number; gestationDay?: number | undefined }
  | { ok: false; action: ReadinessAction; messageBn: string };

/**
 * The ONE place that decides whether an animal may go into the group mix: its pregnancy facts must be there (dry / close-up),
 * its stage must map to a feeding purpose, and its weight must be confirmed and still valid.
 * Both the members list (GET ?members=1) and the mix itself (POST) use this, so they can never disagree.
 */
export async function checkAnimalReadiness(args: {
  customerId: string;
  animalId: string;
  stage: string | null;
  repro: { pregnant?: boolean | null; conceptionDate?: string | null } | undefined;
  weights: WeightStore;
  now?: Date;
}): Promise<AnimalReadiness> {
  const repro = args.repro;
  const stage = args.stage ?? '';
  if (
    (stage === 'DRY' || stage === 'CLOSE_UP') &&
    (repro?.pregnant == null || (stage === 'CLOSE_UP' && !repro.pregnant))
  )
    return { ok: false, action: 'PREGNANCY', messageBn: 'আগে গর্ভাবস্থার তথ্য নিশ্চিত করুন।' };
  if (repro?.pregnant && !repro.conceptionDate)
    return { ok: false, action: 'PREGNANCY', messageBn: 'গর্ভধারণের আনুমানিক তারিখ যোগ করুন।' };
  const gestationDay =
    repro?.pregnant && repro.conceptionDate
      ? Math.floor(
          (Date.now() - Date.parse(`${repro.conceptionDate}T00:00:00Z`)) / 86400000
        ) + 1
      : undefined;
  const purpose = stage === 'DRY' && repro?.pregnant ? 'DRY_PREGNANT' : STAGE_PURPOSE[stage];
  if (!purpose) return { ok: false, action: 'STAGE', messageBn: 'শ্রেণি ঠিক নেই।' };
  const gate = await gateWeight(
    args.weights,
    args.customerId,
    args.animalId,
    purpose === 'FATTENING' ? 'FATTENING' : 'FEED',
    args.now ?? new Date()
  );
  if (!gate.ok) return { ok: false, action: 'WEIGH', messageBn: gate.messageBn };
  return { ok: true, purpose, weightKg: gate.weight.kg, gestationDay };
}

/** Each milking cow's own daily average over the recent days that have a milk record (kg/day; 1 L ≈ 1 kg). */
async function loadMilkOf(animalIds: string[]): Promise<Map<string, number>> {
  const milkOf = new Map<string, number>();
  if (animalIds.length === 0) return milkOf;
  const since = new Date(Date.now() - MILK_DAYS * 86_400_000);
  const rows = await getPrisma().milkRecord.findMany({
    where: { animalId: { in: animalIds }, recordedDate: { gte: since } },
    select: { animalId: true, recordedDate: true, quantityLiters: true },
  });
  const perAnimalDay = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const day = r.recordedDate.toISOString().slice(0, 10);
    const m = perAnimalDay.get(r.animalId) ?? new Map<string, number>();
    m.set(day, (m.get(day) ?? 0) + Number(r.quantityLiters.toString()));
    perAnimalDay.set(r.animalId, m);
  }
  for (const [id, days] of perAnimalDay)
    milkOf.set(id, [...days.values()].reduce((x, y) => x + y, 0) / days.size);
  return milkOf;
}

const bodySchema = z
  .object({
    farmId: z.string().min(1),
    /** CALF | FATTENING | DAIRY. A single animal stage is also accepted and mapped to its group. */
    group: z.string().min(1).max(16).optional(),
    stage: z.string().min(1).max(16).optional(),
    tier: z.enum(['ECONOMY', 'BALANCED', 'HIGH']).optional(),
    /** Feeds the farmer took out of this mix / asked to use. */
    excludeCodes: z.array(z.string().min(1).max(80)).max(100).optional(),
    preferCodes: z.array(z.string().min(1).max(80)).max(100).optional(),
    /** Feeds to use less of (mild penalty in the engine). */
    limitCodes: z.array(z.string().min(1).max(80)).max(100).optional(),
    /** Our own supplement(s) the farmer added to cover a shortfall (only PD_CALCIUM_MASTER is known). */
    addCodes: z
      .array(z.enum(['PD_CALCIUM_MASTER']))
      .max(5)
      .optional(),
    /** code -> lowest share of the dry matter this feed must have (farmer added it / the fix needs it). */
    forceMin: z.record(z.string().min(1).max(80), z.number().min(0.1).max(40)).optional(),
    /** code -> highest share of the dry matter this feed may have (farmer asked to cut it). */
    capMax: z.record(z.string().min(1).max(80), z.number().min(0.1).max(40)).optional(),
    breedGroup: z.enum(['CROSSBRED', 'EXOTIC']).default('CROSSBRED'),
    /** Average milk of the group, kg/day (milking cows only). */
    milkKgPerDay: z.number().min(0).max(60).optional(),
    /** Target daily gain, kg (fattening / growing groups). */
    targetAdgKg: z.number().min(0).max(2).optional(),
    batchKg: z.number().positive().max(100000).optional(),
    batchDays: z.number().positive().max(366).optional(),
    /** true = keep this formula as the section's current one (what each animal's page shows). */
    save: z.boolean().optional(),
    /** Animals the farmer left out of this mix for now (they get no share of the section mix). */
    excludeAnimalIds: z.array(z.string().min(1).max(64)).max(300).optional(),
  })
  .strict();

/**
 * POST /api/mobile/feed/section-formula — one concentrate mix for every animal of a section stage (e.g. all fattening cattle
 * of the "ফ্যাটেনিং" section). Each animal's ration is solved with the farm's own feed list; the concentrate is pooled into one
 * mix, the grass / straw stays per animal. Returns the formula and (with batchKg or batchDays) the weighing chart.
 * Nothing is saved here: this is the working-out.
 */
export async function handleSectionFormula(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be JSON', 400);
  }
  const p = bodySchema.safeParse(json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'সঠিক তথ্য দিন', 422, p.error.flatten());
  const d = p.data;
  const group = d.group && isGroup(d.group) ? d.group : d.stage ? groupOfStage(d.stage) : null;
  if (!group) return jsonError('GROUP_NOT_SUPPORTED', 'এই শ্রেণির জন্য ফর্মুলা এখনো নেই।', 422);
  const stages = MIX_GROUPS[group].stages as readonly string[];
  const cid = auth.ctx.customerProfileId;
  const prisma = getPrisma();

  const farm = await prisma.farm.findFirst({
    where: { id: d.farmId, customerId: cid, active: true },
    select: { id: true, name: true },
  });
  if (!farm) return jsonError('FARM_NOT_FOUND', 'খামারটি পাওয়া যায়নি।', 404);

  const lib = await loadFarmLibrary(cid);
  if (lib.codes.size === 0) {
    return jsonError('FARM_LIBRARY_EMPTY', 'আগে খামারের খাদ্য-ভাণ্ডারে খাবার যোগ করুন।', 422);
  }

  const animals = await prisma.animal.findMany({
    where: {
      ownerId: cid,
      farmId: farm.id,
      deletedAt: null,
      status: 'ACTIVE',
      stage: { in: [...stages] },
    },
    orderBy: { createdAt: 'asc' },
    take: MAX_ANIMALS + 1,
    select: { id: true, name: true, tagNumber: true, dateOfBirth: true, stage: true },
  });
  if (animals.length === 0) return jsonError('NO_ANIMALS', 'এই দলে কোনো প্রাণী নেই।', 422);
  if (animals.length > MAX_ANIMALS)
    return jsonError(
      'TOO_MANY_ANIMALS',
      `একসাথে সর্বোচ্চ ${MAX_ANIMALS}টি প্রাণীর হিসাব করা যায়।`,
      422
    );

  const feed = createPrismaFeedStore();
  const weights = createPrismaWeightStore();
  const skipped: { animalId: string; label: string; messageBn: string }[] = [];
  const labelOf = (a: (typeof animals)[number]): string => a.tagNumber ?? a.name ?? a.id.slice(-6);
  const pdAdd = (d.addCodes ?? []).includes('PD_CALCIUM_MASTER')
    ? DEFAULT_PD_CATALOG.products.PD_CALCIUM_MASTER
    : null;
  const custom = lib.list.custom;
  const tierUsed: Tier = d.tier ?? DEFAULT_TIER;
  const excluded = new Set([...(d.excludeCodes ?? []), ...lib.list.unavailable]);

  // Milk of each milking cow: her own daily average over the last days that have a record (kg/day, 1 L ~ 1.03 kg ~ taken as 1).
  const milkingIds = animals.filter((a) => a.stage === 'DAIRY_MILKING').map((a) => a.id);
  const milkOf = await loadMilkOf(milkingIds);
  const groupAvgMilk =
    milkOf.size > 0 ? [...milkOf.values()].reduce((x, y) => x + y, 0) / milkOf.size : null;
  const assumed: { animalId: string; label: string; messageBn: string }[] = [];
  const solved = new Map<string, RationOptions | null>();
  const relaxedKeys = new Set<string>();
  const perAnimal: { animalId: string; label: string; options: RationOptions }[] = [];
  const detail: {
    animalId: string;
    label: string;
    stage: string;
    weightKg: number;
    milkKgPerDay: number | null;
    purpose?: FeedingPurpose | undefined;
    ageMonths?: number | undefined;
    gestationDay?: number | undefined;
  }[] = [];

  // Milk calves have their own section (milk + starter); they are not part of the dry-feed mix.
  const milkIds = group === 'CALF' ? (await loadMilkCalves(cid, farm.id)).ids : new Set<string>();
  // Animals the farmer left out by hand are skipped with their own reason (and stay out of the saved mix).
  const excludedAnimals = new Set(d.excludeAnimalIds ?? []);
  const reproductive = await loadReproductiveStates(cid, animals.map((a) => a.id));
  for (const a of animals) {
    if (milkIds.has(a.id)) continue;
    const label = labelOf(a);
    const stage = a.stage ?? '';
    if (excludedAnimals.has(a.id)) {
      skipped.push({ animalId: a.id, label, messageBn: 'এবার বাদ রাখা হয়েছে।' });
      continue;
    }
    const ready = await checkAnimalReadiness({
      customerId: cid,
      animalId: a.id,
      stage: a.stage,
      repro: reproductive.get(a.id),
      weights,
    });
    if (!ready.ok) {
      skipped.push({ animalId: a.id, label, messageBn: ready.messageBn });
      continue;
    }
    const { purpose, gestationDay } = ready;
    let milk: number | null = null;
    if (purpose === 'DAIRY') {
      milk = milkOf.get(a.id) ?? groupAvgMilk;
      if (milk === null) {
        // Incomplete data must not block the mix: assume a typical yield; the farmer can fix it later in the cow's own profile.
        milk = DEFAULT_MILK_KG;
        assumed.push({
          animalId: a.id,
          label,
          messageBn: `দুধের রেকর্ড নেই — দিনে ${DEFAULT_MILK_KG} লিটার ধরা হয়েছে।`,
        });
      } else if (!milkOf.has(a.id)) {
        assumed.push({
          animalId: a.id,
          label,
          messageBn: `দুধের রেকর্ড নেই — দলের গড় ${Math.round(milk * 10) / 10} লিটার ধরা হয়েছে।`,
        });
      }
    }
    const ageMonths = a.dateOfBirth
      ? Math.max(0, Math.floor((Date.now() - a.dateOfBirth.getTime()) / (30.4375 * 86_400_000)))
      : undefined;
    // Animals alike in purpose, weight (to 10 kg), milk (to 1 kg) and age band share one optimisation.
    const key = [
      purpose,
      Math.round(ready.weightKg / 10),
      milk === null ? '-' : Math.round(milk),
      ageMonths === undefined ? '-' : Math.floor(ageMonths / 3),
      gestationDay ?? '-',
    ].join('|');
    let opts = solved.get(key);
    if (opts === undefined) {
      const input: RationRequestInput = {
        animal: {
          purpose,
          breedGroup: d.breedGroup,
          bodyWeightKg: Math.round(ready.weightKg / 10) * 10 || ready.weightKg,
          ...(ageMonths !== undefined ? { ageMonths } : {}),
          ...(milk !== null ? { milkKgPerDay: Math.round(milk) } : {}),
          ...(gestationDay !== undefined ? { gestationDay } : {}),
          ...(purpose === 'FATTENING' && d.targetAdgKg !== undefined
            ? { targetAdgKg: d.targetAdgKg }
            : {}),
        },
        ingredientCodes: [...lib.codes].filter((c) => !excluded.has(c)),
        ...(excluded.size > 0 ? { excludedCodes: [...excluded] } : {}),
        libraryOnly: true,
        farmerPrices: lib.list.prices,
        ...(custom.length > 0 ? { customIngredients: custom } : {}),
        ...(pdAdd ? { addPdGapFill: ['PD_CALCIUM_MASTER' as const] } : {}),
        ...(d.forceMin && Object.keys(d.forceMin).length > 0
          ? { requiredMinPercentDm: d.forceMin }
          : {}),
        ...(d.capMax && Object.keys(d.capMax).length > 0 ? { maxPercentDm: d.capMax } : {}),
        ...(lib.list.preferred.length + (d.preferCodes?.length ?? 0) > 0
          ? { preferredCodes: [...new Set([...lib.list.preferred, ...(d.preferCodes ?? [])])] }
          : {}),
        ...(lib.list.limited.length + (d.limitCodes?.length ?? 0) > 0
          ? {
              limitedCodes: [...new Set([...lib.list.limited, ...(d.limitCodes ?? [])])].filter(
                (c) => !(d.preferCodes ?? []).includes(c)
              ),
            }
          : {}),
      };
      let options = await generateRationOptions(feed, input);
      // A minimum share the farmer asked for (e.g. a calcium source) is a wish, not a law: if one animal cannot have a safe ration with
      // it (a small calf with a high protein need), that animal is solved without it instead of being dropped from the group.
      const tierSolved = (o: typeof options): boolean => {
        if (!o.ok) return false;
        const r = o.rations.rations.find((x) => x.tier === tierUsed);
        return !!r && r.qualified && !r.safety.blocked && r.result.lines.length > 0;
      };
      if (d.forceMin && Object.keys(d.forceMin).length > 0 && !tierSolved(options)) {
        const { requiredMinPercentDm: _wish, ...withoutWish } = input;
        const again = await generateRationOptions(feed, withoutWish);
        if (tierSolved(again)) {
          options = again;
          relaxedKeys.add(key);
        }
      }
      opts = options.ok ? options : null;
      solved.set(key, opts);
    }
    if (!opts) {
      skipped.push({ animalId: a.id, label, messageBn: 'এই প্রাণীর জন্য নিরাপদ রেশন পাওয়া যায়নি।' });
      continue;
    }
    if (relaxedKeys.has(key) && d.forceMin) {
      assumed.push({
        animalId: a.id,
        label,
        messageBn: `${Object.entries(d.forceMin)
          .map(([c, v]) => `${c} (${v}%)`)
          .join(
            ', '
          )} রাখলে এই প্রাণীর নিরাপদ রেশন হয় না, তাই এই প্রাণীর জন্য সেটি ছাড়া হিসাব করা হয়েছে।`,
      });
    }
    perAnimal.push({ animalId: a.id, label, options: opts });
    detail.push({
      animalId: a.id,
      label,
      stage,
      weightKg: Math.round(ready.weightKg),
      milkKgPerDay: milk === null ? null : Math.round(milk * 10) / 10,
      purpose,
      ...(ageMonths !== undefined ? { ageMonths } : {}),
      ...(gestationDay !== undefined ? { gestationDay } : {}),
    });
  }

  /** The animal's ration of one tier, or null when that tier is not safe / complete for it. */
  const pick = (o: RationOptions, t: Tier) => {
    const r = o.rations.rations.find((x) => x.tier === t);
    return r && r.qualified && !r.safety.blocked && r.result.lines.length > 0 ? r : null;
  };
  /** Why a tier is not offered for an animal (the engine's own reasons, in Bengali). */
  const whyNot = (o: RationOptions, t: Tier): string => {
    const r = o.rations.rations.find((x) => x.tier === t);
    if (!r) return '';
    const reasons = [...(r.unmetBn ?? []), ...(r.safety?.blockReasonsBn ?? [])].filter(Boolean);
    return reasons.length > 0
      ? ` কারণ: ${[...new Set(reasons)].slice(0, 3).join('; ')}`
      : r.result.lines.length === 0
        ? ' কারণ: কোনো খাবার ব্যবহার করা যায়নি।'
        : '';
  };
  const tierFormulas = await Promise.all(
    TIERS.map(async (t) => {
      const ins: GroupAnimalInput[] = [];
      let cost = 0;
      let unavailable = 0;
      for (const pa of perAnimal) {
        const r = pick(pa.options, t);
        if (!r) {
          unavailable += 1;
          continue;
        }
        ins.push({ animalId: pa.animalId, label: pa.label, result: r.result });
        cost += r.result.totals.costTk;
      }
      // An animal whose own concentrate is far from the section mix (same limit the core uses): shown as "আলাদা" in the app.
      const built = buildGroupFormula(ins);
      const formula: GroupFormula | null = built
        ? {
            ...built,
            animals: built.animals.map((x) => ({
              ...x,
              farFromMix: x.deviationPercent > GROUP_MIX_DRAFT.deviationWarnPercent,
            })),
          }
        : null;
      const mixPrices = await loadFeedPrices(cid, formula?.mix.map((m) => m.code) ?? []);
      const mixPriceReady =
        formula !== null &&
        formula.mix.length > 0 &&
        formula.mix.every((m) => mixPrices.has(m.code));
      const mixCost = mixPriceReady
        ? formula!.mix.reduce((sum, m) => sum + m.kgPerDay * (mixPrices.get(m.code)?.price ?? 0), 0)
        : 0;
      return {
        tier: t,
        inputs: ins,
        formula,
        costPerDayTk: r2(cost),
        mixCostPerDayTk: r2(mixCost),
        mixPriceReady,
        unavailable,
      };
    })
  );
  const tiers = tierFormulas.map((x) => ({
    tier: x.tier,
    labelBn: TIER_BN[x.tier],
    ok: x.formula !== null,
    headCount: x.inputs.length,
    unavailable: x.unavailable,
    mixKgPerDay: x.formula ? r2(x.formula.mixKgPerDay) : 0,
    costPerDayTk: x.costPerDayTk,
    mixCostPerDayTk: x.mixCostPerDayTk,
    mixPriceReady: x.mixPriceReady,
    /** Price of one kg of the mix (feeds only; grass / straw not counted). */
    mixCostPerKgTk:
      x.mixPriceReady && x.formula && x.formula.mixKgPerDay > 0
        ? r2(x.mixCostPerDayTk / x.formula.mixKgPerDay)
        : null,
    costPerHeadTk: x.inputs.length > 0 ? r2(x.costPerDayTk / x.inputs.length) : 0,
    topBn: x.formula ? x.formula.mix.slice(0, 4).map((m) => `${m.nameBn} ${m.sharePercent}%`) : [],
  }));
  const chosenTier = tierFormulas.find((x) => x.tier === tierUsed)!;
  const formula = chosenTier.formula;
  for (const pa of perAnimal) {
    if (!pick(pa.options, tierUsed))
      skipped.push({
        animalId: pa.animalId,
        label: pa.label,
        messageBn: `এই প্রাণীর জন্য "${TIER_BN[tierUsed]}" রেশন সম্ভব নয়।${whyNot(pa.options, tierUsed)}`,
      });
  }
  // Per-animal nutrient report of the chosen tier + the group's average against the standard band.
  const analysisAcc = new Map<
    string,
    {
      sum: number;
      minSum: number;
      minN: number;
      maxSum: number;
      maxN: number;
      met: number;
      n: number;
    }
  >();
  const detailFull = detail.map((dt) => {
    const pa = perAnimal.find((x) => x.animalId === dt.animalId);
    const r = pa ? pick(pa.options, tierUsed) : null;
    if (!r) return { ...dt, nutrients: [], dmKg: null, asFedKg: null, costTk: null };
    for (const n of r.result.nutrients) {
      const a = analysisAcc.get(n.nutrient) ?? {
        sum: 0,
        minSum: 0,
        minN: 0,
        maxSum: 0,
        maxN: 0,
        met: 0,
        n: 0,
      };
      a.sum += n.achieved;
      a.n += 1;
      if (n.min !== undefined) {
        a.minSum += n.min;
        a.minN += 1;
      }
      if (n.max !== undefined) {
        a.maxSum += n.max;
        a.maxN += 1;
      }
      if (n.status === 'met' || n.status === 'info') a.met += 1;
      analysisAcc.set(n.nutrient, a);
    }
    return {
      ...dt,
      nutrients: r.result.nutrients.map((n) => ({
        nutrient: n.nutrient,
        nameBn: NUTRIENT_BN[n.nutrient]?.nameBn ?? n.nutrient,
        unit: NUTRIENT_BN[n.nutrient]?.unit ?? '',
        achieved: r2(n.achieved),
        min: n.min === undefined ? null : r2(n.min),
        max: n.max === undefined ? null : r2(n.max),
        status: n.status,
      })),
      dmKg: r2(r.result.totals.dmKg),
      asFedKg: r2(r.result.totals.asFedKg),
      costTk: r2(r.result.totals.costTk),
    };
  });
  const analysis = [...analysisAcc.entries()].map(([k, a]) => ({
    nutrient: k,
    nameBn: NUTRIENT_BN[k]?.nameBn ?? k,
    unit: NUTRIENT_BN[k]?.unit ?? '',
    avg: r2(a.sum / a.n),
    min: a.minN > 0 ? r2(a.minSum / a.minN) : null,
    max: a.maxN > 0 ? r2(a.maxSum / a.maxN) : null,
    metCount: a.met,
    total: a.n,
  }));
  // The farm's feeds, so the farmer can add one back into the mix.
  const records = await feed.listIngredientRecords();
  const nameOf = new Map(records.map((r) => [r.ingredientCode, r.nameBn]));
  // For each feed the farmer could add: what it does to the nutrients that are out of range right now.
  const outOfRange = analysis.filter(
    (a) =>
      (a.nutrient === 'ca' || a.nutrient === 'p' || a.nutrient === 'cp') &&
      ((a.min !== null && a.avg < a.min) || (a.max !== null && a.avg > a.max))
  );
  const compOf = (code: string, k: string): number => {
    const r = records.find((x) => x.ingredientCode === code) ?? null;
    if (!r) return 0;
    return Number(
      k === 'ca' ? (r.caPercent ?? 0) : k === 'p' ? (r.pPercent ?? 0) : (r.cpPercent ?? 0)
    );
  };
  const library = [...lib.codes].map((code) => {
    const helpsBn: string[] = [];
    const worsensBn: string[] = [];
    for (const a of outOfRange) {
      const c = compOf(code, a.nutrient);
      const low = a.min !== null && a.avg < a.min;
      if (c > a.avg * 1.5 && c > 0.05)
        (low ? helpsBn : worsensBn).push(
          `${NUTRIENT_BN[a.nutrient]?.nameBn ?? a.nutrient} ${low ? 'বাড়ায়' : 'আরও বাড়াবে'}`
        );
    }
    return {
      code,
      nameBn: nameOf.get(code) ?? lib.list.custom.find((c) => c.code === code)?.nameBn ?? code,
      helpsBn,
      worsensBn,
    };
  });
  // Calcium / phosphorus out of range for the group: what can be added (or reduced) to bring it back.
  const mixCodes = new Set((formula?.mix ?? []).map((m) => m.code));
  const recOf = new Map(records.map((r) => [r.ingredientCode, r]));
  // Mean share of each feed in the chosen tier's rations (% of dry matter), to suggest a cut.
  const meanShareOf = (code: string): number => {
    const ins = chosenTier.inputs;
    if (ins.length === 0) return 0;
    return (
      ins.reduce(
        (sum, i) => sum + (i.result.lines.find((l) => l.code === code)?.percentDm ?? 0),
        0
      ) / ins.length
    );
  };
  const avgOf = (k: string) => analysis.find((x) => x.nutrient === k);
  const fixes = analysis.flatMap((a) => {
    if (a.nutrient !== 'ca' && a.nutrient !== 'p') return [];
    const low = a.min !== null && a.avg < a.min;
    const high = a.max !== null && a.avg > a.max;
    if (!low && !high) return [];
    const other = a.nutrient === 'ca' ? 'p' : 'ca';
    const o = avgOf(other);
    const otherHigh = !!o && o.max !== null && o.avg > o.max;
    const content = (r: { caPercent?: unknown; pPercent?: unknown }, k: string) =>
      Number((k === 'ca' ? r.caPercent : r.pPercent) ?? 0);
    // Share of the dry matter a supplement needs to close the group's average gap (gap in %-points of DM / its content in % of DM).
    const needShare = (contentPct: number): number | null =>
      a.min !== null && contentPct > 0
        ? Math.min(
            40,
            Math.max(0.1, Math.ceil(((a.min - a.avg) / contentPct) * 100 * 10 * 1.05) / 10)
          )
        : null;
    const candidates = low
      ? [
          ...records
            .filter(
              (r) =>
                lib.codes.has(r.ingredientCode) &&
                !mixCodes.has(r.ingredientCode) &&
                !excluded.has(r.ingredientCode) &&
                (r.klass ??
                  classifyIngredient(r.ingredientCode, r.dmPercent, r.cpPercent, r.ndfPercent)) ===
                  'MINERAL' &&
                r.ingredientCode !== 'BD_DCP' &&
                content(r, a.nutrient) > 0
            )
            .map((r) => ({
              code: r.ingredientCode,
              source: 'LIBRARY' as const,
              nameBn: r.nameBn,
              caPercent: r2(content(r, 'ca'), 1),
              pPercent: r2(content(r, 'p'), 1),
              warnBn:
                otherHigh && content(r, other) > 0
                  ? `এতে ${NUTRIENT_BN[other]?.nameBn ?? other}ও আছে, যা এখনই বেশি — আরও বাড়তে পারে।`
                  : null,
              suggestMinPercentDm: needShare(content(r, a.nutrient)),
            })),
          ...(pdAdd
            ? []
            : [
                {
                  code: 'PD_CALCIUM_MASTER',
                  source: 'PD' as const,
                  nameBn: DEFAULT_PD_CATALOG.products.PD_CALCIUM_MASTER.nameBn,
                  suggestMinPercentDm: needShare(
                    DEFAULT_PD_CATALOG.products.PD_CALCIUM_MASTER.caPercentAsFed /
                      (DEFAULT_PD_CATALOG.products.PD_CALCIUM_MASTER.dmPercent / 100)
                  ),
                  caPercent: r2(DEFAULT_PD_CATALOG.products.PD_CALCIUM_MASTER.caPercentAsFed, 1),
                  pPercent: r2(DEFAULT_PD_CATALOG.products.PD_CALCIUM_MASTER.pPercentAsFed, 1),
                  warnBn:
                    [
                      otherHigh
                        ? `এতে ${NUTRIENT_BN[other]?.nameBn ?? other}ও আছে, যা এখনই বেশি — আরও বাড়তে পারে।`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' ') || null,
                },
              ]),
        ]
      : [];
    const reduceBn = high
      ? (formula?.mix ?? [])
          .map((m) => ({
            code: m.code,
            nameBn: m.nameBn,
            meanShare: meanShareOf(m.code),
            score: (m.sharePercent / 100) * content(recOf.get(m.code) ?? {}, a.nutrient),
          }))
          .filter((x) => x.score > 0)
          .sort((x, y) => y.score - x.score)
          .slice(0, 3)
          .map((x) => ({
            code: x.code,
            nameBn: x.nameBn,
            suggestMaxPercentDm:
              x.meanShare > 0.2 ? Math.max(0.1, Math.floor(x.meanShare * 0.5 * 10) / 10) : null,
          }))
      : [];
    return [
      {
        nutrient: a.nutrient,
        nameBn: a.nameBn,
        status: low ? ('low' as const) : ('high' as const),
        avg: a.avg,
        min: a.min,
        max: a.max,
        candidates,
        reduceBn,
      },
    ];
  });
  if (!formula) {
    return jsonError(
      'NO_RATION',
      `এই বদল বা খাবার দিয়ে ${'"'}${TIER_BN[tierUsed]}${'"'} রেশন তৈরি করা যায়নি।${skipped.find((x) => x.messageBn.includes('কারণ:'))?.messageBn.split('সম্ভব নয়।')[1] ?? ''}`,
      422,
      { skipped, tiers }
    );
  }
  const want =
    d.batchKg !== undefined
      ? { totalKg: d.batchKg }
      : d.batchDays !== undefined
        ? { days: d.batchDays }
        : null;
  const chart = want ? buildBatchChart(formula, want) : null;
  // What the mix was worked out from: the app puts these back when the mix has to be re-calculated.
  const params = {
    excludeCodes: d.excludeCodes ?? [],
    preferCodes: d.preferCodes ?? [],
    limitCodes: d.limitCodes ?? [],
    addCodes: d.addCodes ?? [],
    forceMin: d.forceMin ?? {},
    capMax: d.capMax ?? {},
    breedGroup: d.breedGroup,
    tier: tierUsed,
    ...(d.targetAdgKg !== undefined ? { targetAdgKg: d.targetAdgKg } : {}),
    ...(d.batchDays !== undefined ? { batchDays: d.batchDays } : {}),
    ...(d.batchKg !== undefined ? { batchKg: d.batchKg } : {}),
    ...(d.milkKgPerDay !== undefined ? { milkKgPerDay: d.milkKgPerDay } : {}),
    excludeAnimalIds: d.excludeAnimalIds ?? [],
  };
  let savedAt: Date | null = null;
  if (d.save) {
    savedAt = new Date();
    const key = formulaKey(farm.id, group);
    const valueJson = {
      tier: tierUsed,
      formula,
      skipped,
      detail: detailFull,
      params,
      tiers,
      analysis,
      assumed,
      savedAt: savedAt.toISOString(),
    } as unknown as Prisma.InputJsonValue;
    await prisma.setting.upsert({
      where: { key },
      create: { key, valueJson },
      update: { valueJson },
    });
  }
  return jsonOk({
    farm,
    group,
    groupLabelBn: MIX_GROUPS[group].labelBn,
    tier: tierUsed,
    tiers,
    formula,
    detail: detailFull,
    analysis,
    library,
    params,
    chart,
    skipped,
    assumed,
    fixes,
    dmShare: Object.fromEntries(
      (formula?.mix ?? []).map((m) => [m.code, r2(meanShareOf(m.code), 1)])
    ),
    savedAt,
  });
}

/** Where a section stage's current formula is kept (no extra table: the same settings store as the farm feed list). */
export const formulaKey = (farmId: string, stage: string): string =>
  `feed.section-formula:${farmId}:${stage}`;

export type SavedFormula = {
  tier: string | null;
  formula: { animals: { animalId: string }[]; mixKgPerDay: number } & Record<string, unknown>;
  skipped: unknown[];
  params: unknown;
  savedAt: string;
  detail?: { animalId: string; stage?: string }[];
};

export interface GroupMemberRow {
  animalId: string;
  name: string;
  tagNumber: string | null;
  photoUrl: string | null;
  sex: string;
  stage: string | null;
  ageMonths: number | null;
  breedBn: string | null;
  /** Latest confirmed weight (kg), even when it is too old for the mix. */
  weightKg: number | null;
  weightOn: string | null;
  milkKgPerDay: number | null;
  /** true when this animal can go into the group mix right now. */
  ready: boolean;
  /** Why it cannot (Bengali), null when it can. */
  reasonBn: string | null;
  /** What the farmer has to fix first: a weight, the pregnancy facts, or the animal's stage. */
  action: ReadinessAction | null;
}

/**
 * The animals of one group (its stage) with what the mix and the member list need: identity, latest weight, milk, and whether they
 * are ready for the mix. Readiness comes from `checkAnimalReadiness` — the same check the mix itself uses.
 */
export async function loadGroupMembers(
  customerId: string,
  farmId: string,
  group: MixGroup
): Promise<{
  members: GroupMemberRow[];
  milkCalves: {
    animalId: string;
    name: string;
    photoUrl: string | null;
    ageDays: number | null;
    weightKg: number;
    litersPerDay: number;
    starterKgPerDay: number;
    weanDate: string | null;
  }[];
  truncated: boolean;
}> {
  const prisma = getPrisma();
  const stages = MIX_GROUPS[group].stages as readonly string[];
  const animals = await prisma.animal.findMany({
    where: {
      ownerId: customerId,
      farmId,
      deletedAt: null,
      status: 'ACTIVE',
      stage: { in: [...stages] },
    },
    orderBy: { createdAt: 'asc' },
    take: MAX_ANIMALS + 1,
    select: {
      id: true,
      name: true,
      tagNumber: true,
      sex: true,
      stage: true,
      dateOfBirth: true,
      breed: { select: { labelBn: true } },
      photos: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true, mediaAssetId: true } },
    },
  });
  const truncated = animals.length > MAX_ANIMALS;
  const rows = animals.slice(0, MAX_ANIMALS);
  const milk = group === 'CALF' ? await loadMilkCalves(customerId, farmId) : null;
  const milkIds = milk?.ids ?? new Set<string>();
  const inGroup = rows.filter((a) => !milkIds.has(a.id));
  const weights = createPrismaWeightStore();
  const milkOf = await loadMilkOf(
    inGroup.filter((a) => a.stage === 'DAIRY_MILKING').map((a) => a.id)
  );
  const reproductive = await loadReproductiveStates(customerId, inGroup.map((a) => a.id));
  const lastWeight = await Promise.all(
    inGroup.map((a) => weights.listConfirmed(a.id, 1).catch(() => []))
  );
  const members: GroupMemberRow[] = [];
  for (let i = 0; i < inGroup.length; i++) {
    const a = inGroup[i]!;
    const ready = await checkAnimalReadiness({
      customerId,
      animalId: a.id,
      stage: a.stage,
      repro: reproductive.get(a.id),
      weights,
    });
    const w = lastWeight[i]?.[0] ?? null;
    const ageMonths = a.dateOfBirth
      ? Math.max(0, Math.floor((Date.now() - a.dateOfBirth.getTime()) / (30.4375 * 86_400_000)))
      : null;
    const ownMilk = milkOf.get(a.id);
    members.push({
      animalId: a.id,
      name: a.name ?? 'নামহীন',
      tagNumber: a.tagNumber,
      photoUrl:
        a.photos[0]?.url ??
        (a.photos[0]?.mediaAssetId ? `/api/mobile/uploads/${a.photos[0].mediaAssetId}` : null),
      sex: a.sex,
      stage: a.stage,
      ageMonths,
      breedBn: a.breed?.labelBn ?? null,
      weightKg: w ? r2(w.kg, 1) : null,
      weightOn: w ? w.measuredAt.toISOString().slice(0, 10) : null,
      milkKgPerDay: ownMilk === undefined ? null : r2(ownMilk, 1),
      ready: ready.ok,
      reasonBn: ready.ok ? null : ready.messageBn,
      action: ready.ok ? null : ready.action,
    });
  }
  return {
    members,
    milkCalves: (milk?.calves ?? []).map((c) => ({
      animalId: c.animalId,
      name: c.label,
      photoUrl: c.photoUrl,
      ageDays: c.ageDays,
      weightKg: c.weightKg,
      litersPerDay: c.litersPerDay,
      starterKgPerDay: c.starterKgPerDay,
      weanDate: c.weanDate,
    })),
    truncated,
  };
}

/**
 * GET /api/mobile/feed/section-formula?farmId=&stage=[&batchKg=|&batchDays=]  — the saved formula of a section stage (+ weighing chart).
 * GET /api/mobile/feed/section-formula?animalId=  — the formula of the animal's own section stage, with this animal's part.
 */
export async function handleGetSectionFormula(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const cid = auth.ctx.customerProfileId;
  const prisma = getPrisma();
  const q = new URL(request.url).searchParams;
  let farmId = q.get('farmId');
  let stage = q.get('group') ?? q.get('stage');
  const animalId = q.get('animalId');
  if (animalId) {
    const a = await prisma.animal.findFirst({
      where: { id: animalId, ownerId: cid, deletedAt: null },
      select: { farmId: true, stage: true },
    });
    if (!a || !a.farmId || !a.stage) return jsonOk({ saved: null });
    farmId = a.farmId;
    stage = a.stage;
  }
  if (!farmId || !stage) return jsonError('VALIDATION_ERROR', 'farmId ও group দিন', 422);
  const grp = isGroup(stage) ? stage : groupOfStage(stage);
  if (!grp) return jsonOk({ saved: null });
  const farm = await prisma.farm.findFirst({
    where: { id: farmId, customerId: cid },
    select: { id: true, name: true },
  });
  if (!farm) return jsonError('FARM_NOT_FOUND', 'খামারটি পাওয়া যায়নি।', 404);
  if (q.get('library') === '1') {
    // Cheap pre-check for the setup page: the farm's feeds and the head count of this group (no formulation here).
    const lib = await loadFarmLibrary(cid);
    const records = await createPrismaFeedStore().listIngredientRecords();
    const nameOf = new Map(records.map((r) => [r.ingredientCode, r.nameBn]));
    const klassOf = new Map(
      records.map((r) => [
        r.ingredientCode,
        r.klass ?? classifyIngredient(r.ingredientCode, r.dmPercent, r.cpPercent, r.ndfPercent),
      ])
    );
    const own = new Set(lib.list.own ?? []);
    const library = [...lib.codes].map((code) => ({
      code,
      /** Grass / straw / silage stay per animal; everything else can go into the mix. */
      klass: klassOf.get(code) ?? null,
      own: own.has(code),
      unavailable: lib.list.unavailable.includes(code),
      nameBn: nameOf.get(code) ?? lib.list.custom.find((c) => c.code === code)?.nameBn ?? code,
    }));
    const headCount = await prisma.animal.count({
      where: {
        ownerId: cid,
        farmId: farm.id,
        deletedAt: null,
        status: 'ACTIVE',
        stage: { in: [...MIX_GROUPS[grp].stages] as never[] },
      },
    });
    return jsonOk({ farm, group: grp, library, headCount });
  }
  if (q.get('members') === '1') {
    const members = await loadGroupMembers(cid, farm.id, grp);
    const row = await prisma.setting.findUnique({ where: { key: formulaKey(farm.id, grp) } });
    const savedMix = (row?.valueJson ?? null) as SavedFormula | null;
    return jsonOk({
      farm,
      group: grp,
      groupLabelBn: MIX_GROUPS[grp].labelBn,
      members: members.members,
      milkCalves: members.milkCalves,
      headCount: members.members.length,
      inMixCount: members.members.filter((m) => m.ready).length,
      truncated: members.truncated,
      // What the last mix was worked out from (the app puts it back when it has to be re-calculated).
      saved: savedMix ? { savedAt: savedMix.savedAt, tier: savedMix.tier, params: savedMix.params } : null,
    });
  }
  const row =
    (await prisma.setting.findUnique({ where: { key: formulaKey(farm.id, grp) } })) ??
    (await prisma.setting.findUnique({ where: { key: formulaKey(farm.id, stage) } }));
  const saved = (row?.valueJson ?? null) as SavedFormula | null;
  if (!saved) return jsonOk({ farm, group: grp, saved: null });
  const eligible = await eligibleFormulaAnimals(cid, farm.id, MIX_GROUPS[grp].stages, saved);
  if (!eligible.size) return jsonOk({ farm, group: grp, saved: null, needsReview: true });
  const kg = Number(q.get('batchKg'));
  const days = Number(q.get('batchDays'));
  const f = saved.formula as unknown as Parameters<typeof buildBatchChart>[0];
  const chart =
    kg > 0 ? buildBatchChart(f, { totalKg: kg }) : days > 0 ? buildBatchChart(f, { days }) : null;
  const mine = animalId
    ? (saved.formula.animals.find((x) => x.animalId === animalId) ?? null)
    : null;
  return jsonOk({ farm, group: grp, groupLabelBn: MIX_GROUPS[grp].labelBn, saved, chart, mine });
}

export type SavedGroupMix = {
  detail?: { animalId: string; stage?: string }[];
  tier?: string | null;
  formula?: {
    mix?: { code: string; nameBn: string; sharePercent: number; kgPerDay: number }[];
    mixKgPerDay?: number;
    roughageTotals?: { code: string; nameBn: string; asFedKg: number }[];
    animals?: { animalId: string }[];
  } | null;
  skipped?: { animalId: string; messageBn: string }[];
  tiers?: { tier: string; costPerDayTk?: number; mixCostPerKgTk?: number }[];
  savedAt?: string;
};

/**
 * GET /api/mobile/feed/farm-plan?farmId=
 * One look at the farm's feeding: for each of the three mixes (dairy+pregnant, fattening, calf) whether it is set, how much
 * to feed today / in 7 days, which animals it does not cover yet, and how long the farm's feed stock lasts.
 */
export async function handleFarmFeedPlan(request: Request): Promise<Response> {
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

  const animals = await prisma.animal.findMany({
    where: {
      ownerId: cid,
      farmId: farm.id,
      deletedAt: null,
      status: 'ACTIVE',
      stage: { not: null },
    },
    select: { id: true, stage: true, tagNumber: true, name: true },
  });
  const stockRows = await prisma.farmFeedStock.findMany({
    where: { customerId: cid, isActive: true },
    select: { feedCode: true, onHandKg: true },
  });
  const onHand = new Map(stockRows.map((s) => [s.feedCode, Number(s.onHandKg.toString())]));
  const need = new Map<string, { nameBn: string; kgPerDay: number }>();
  const add = (code: string, nameBn: string, kg: number) =>
    need.set(code, { nameBn, kgPerDay: (need.get(code)?.kgPerDay ?? 0) + kg });

  const milk = await loadMilkCalves(cid, farm.id);
  const groups = [];
  for (const g of Object.keys(MIX_GROUPS) as MixGroup[]) {
    const stages = MIX_GROUPS[g].stages as readonly string[];
    const inGroup = animals.filter(
      (a) => a.stage !== null && stages.includes(a.stage) && !(g === 'CALF' && milk.ids.has(a.id))
    );
    const row =
      (await prisma.setting.findUnique({ where: { key: formulaKey(farm.id, g) } })) ?? null;
    const saved = (row?.valueJson ?? null) as SavedGroupMix | null;
    const f = saved?.formula ?? null;
    const covered = await eligibleFormulaAnimals(cid, farm.id, stages, saved);
    const skippedWhy = new Map((saved?.skipped ?? []).map((x) => [x.animalId, x.messageBn]));
    // an animal is "left out" either because it was skipped when the mix was set (no weight, no safe ration…) or because it joined afterwards
    const uncovered = inGroup
      .filter((a) => !covered.has(a.id))
      .map((a) => ({
        animalId: a.id,
        label: a.tagNumber ?? a.name ?? a.id.slice(-6),
        reasonBn: skippedWhy.get(a.id) ?? (saved ? 'রেশনের তথ্য পুনরায় যাচাই করুন' : null),
        newlyAdded: !skippedWhy.has(a.id),
      }));
    const mix = (f?.mix ?? []).map((m) => ({
      code: m.code,
      nameBn: m.nameBn,
      sharePercent: m.sharePercent,
      kgPerDay: covered.size ? r2(m.kgPerDay) : 0,
    }));
    const prices = await loadFeedPrices(
      cid,
      mix.map((m) => m.code)
    );
    const roughage = (f?.roughageTotals ?? []).map((m) => ({
      code: m.code,
      nameBn: m.nameBn,
      kgPerDay: covered.size ? r2(m.asFedKg) : 0,
    }));
    for (const m of mix) add(m.code, m.nameBn, m.kgPerDay);
    for (const m of roughage) add(m.code, m.nameBn, m.kgPerDay);
    const tier = saved?.tier ?? null;
    const calculatedMixCostPerKg =
      covered.size && f &&
      f.mixKgPerDay &&
      f.mixKgPerDay > 0 &&
      mix.length > 0 &&
      mix.every((m) => prices.has(m.code))
        ? r2(
            mix.reduce((sum, m) => sum + m.kgPerDay * (prices.get(m.code)?.price ?? 0), 0) /
              f.mixKgPerDay
          )
        : null;
    groups.push({
      group: g,
      labelBn: MIX_GROUPS[g].labelBn,
      headCount: inGroup.length,
      coveredAnimals: covered.size,
      saved: f !== null,
      tier,
      tierLabelBn:
        tier && (TIERS as readonly string[]).includes(tier) ? TIER_BN[tier as Tier] : null,
      savedAt: saved?.savedAt ?? null,
      uncovered,
      mixKgPerDay: covered.size ? r2(f?.mixKgPerDay ?? 0) : 0,
      needsReview: Boolean(f) && !covered.size,
      // Always use the same current product-price resolver as the mix-production screen.
      // Saved formula costs are historical snapshots and must not override today's prices.
      costPerDayTk:
        calculatedMixCostPerKg !== null ? r2(calculatedMixCostPerKg * (f?.mixKgPerDay ?? 0)) : null,
      mixCostPerKgTk: calculatedMixCostPerKg,
      mixPriceReady: calculatedMixCostPerKg !== null,
      mix,
      roughage,
    });
  }
  const feeds = [...need.entries()]
    .map(([code, v]) => {
      const have = onHand.get(code) ?? null;
      return {
        code,
        nameBn: v.nameBn,
        kgPerDay: r2(v.kgPerDay),
        kg7: r2(v.kgPerDay * 7),
        onHandKg: have === null ? null : r2(have),
        daysLeft: have === null || v.kgPerDay <= 0 ? null : r2(have / v.kgPerDay, 1),
        shortKg7: have === null ? r2(v.kgPerDay * 7) : r2(Math.max(0, v.kgPerDay * 7 - have)),
      };
    })
    .sort((a, b) => (a.daysLeft ?? -1) - (b.daysLeft ?? -1));
  const cost = groups.reduce((s, x) => s + (x.costPerDayTk ?? 0), 0);
  const libraryCount = (await loadFarmLibrary(cid)).codes.size;
  const withAnimals = groups.filter((x) => x.headCount > 0);
  const setup = {
    animals: animals.length,
    libraryCount,
    groups: groups.map((x) => ({
      group: x.group,
      labelBn: x.labelBn,
      headCount: x.headCount,
      saved: x.saved,
    })),
    groupsToSet: withAnimals.filter((x) => !x.saved).length,
    milkCalves: milk.totals.count,
    stockSet: stockRows.some((x) => Number(x.onHandKg.toString()) > 0),
    // the farm is "running" once it has animals, a feed library and every group with animals has its mix (milk calves need none)
    done:
      (withAnimals.length > 0 || milk.totals.count > 0) &&
      libraryCount > 0 &&
      withAnimals.every((x) => x.saved),
  };
  return jsonOk({
    farm,
    setup,
    groups,
    milkCalves: {
      count: milk.totals.count,
      litersPerDay: milk.totals.litersPerDay,
      starterKgPerDay: milk.totals.starterKgPerDay,
      calves: milk.calves.map((c) => ({
        animalId: c.animalId,
        label: c.label,
        ageDays: c.ageDays,
        weightKg: c.weightKg,
        litersPerDay: c.litersPerDay,
        feedsPerDay: c.feedsPerDay,
        starterKgPerDay: c.starterKgPerDay,
        daysToWean: c.daysToWean,
        weanDate: c.weanDate,
        phase: c.phase,
      })),
    },
    feeds,
    totals: {
      costPerDayTk: r2(cost),
      setGroups: groups.filter((x) => x.saved).length,
      groupsWithAnimals: groups.filter((x) => x.headCount > 0).length,
      uncoveredAnimals: groups.reduce((s, x) => s + x.uncovered.length, 0),
      /** Active animals on the farm with a stage, and how many of them a saved mix actually covers. */
      animals: animals.length,
      coveredAnimals: groups.reduce((s, x) => s + x.coveredAnimals, 0),
    },
  });
}

/** The saved mix as the group check reads it. */
type SavedMixForCheck = {
  tier?: string | null;
  savedAt?: string | null;
  params?: {
    breedGroup?: 'CROSSBRED' | 'EXOTIC';
    targetAdgKg?: number;
    excludeAnimalIds?: string[];
  } | null;
  detail?: {
    animalId: string;
    label?: string;
    stage?: string;
    weightKg?: number;
    milkKgPerDay?: number | null;
    purpose?: FeedingPurpose;
    ageMonths?: number;
    gestationDay?: number;
  }[];
  formula?: {
    mix?: { code: string; nameBn: string; sharePercent: number }[];
    mixKgPerDay?: number;
    animals?: {
      animalId: string;
      label?: string;
      mixKgPerDay: number;
      roughage?: { code: string; nameBn: string; asFedKg: number }[];
    }[];
  } | null;
};

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
type CheckStatus = 'OK' | 'LOW' | 'HIGH' | 'UNKNOWN';
const CHECK_STATUS: Record<string, CheckStatus> = {
  WITHIN_RANGE: 'OK',
  BELOW_MIN: 'LOW',
  ABOVE_MAX: 'HIGH',
  UNKNOWN: 'UNKNOWN',
};

/**
 * GET /api/mobile/feed/section-formula/check?farmId=&group=
 * What each animal of the group really eats from the saved mix: its kg of the mix (split by the mix shares) plus its own grass /
 * straw, judged with the same requirement maths as /feed/analyze. A nutrient with no composition data stays UNKNOWN, never "OK".
 */
export async function handleSectionFormulaCheck(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const cid = auth.ctx.customerProfileId;
  const q = new URL(request.url).searchParams;
  const farmId = q.get('farmId');
  const rawGroup = q.get('group') ?? q.get('stage');
  if (!farmId || !rawGroup) return jsonError('VALIDATION_ERROR', 'farmId ও group দিন', 422);
  const grp = isGroup(rawGroup) ? rawGroup : groupOfStage(rawGroup);
  if (!grp) return jsonError('GROUP_NOT_SUPPORTED', 'এই দলের জন্য হিসাব এখনো নেই।', 422);
  const prisma = getPrisma();
  const farm = await prisma.farm.findFirst({
    where: { id: farmId, customerId: cid, active: true },
    select: { id: true, name: true },
  });
  if (!farm) return jsonError('FARM_NOT_FOUND', 'খামারটি পাওয়া যায়নি।', 404);
  const row = await prisma.setting.findUnique({ where: { key: formulaKey(farm.id, grp) } });
  const saved = (row?.valueJson ?? null) as SavedMixForCheck | null;
  const mix = (saved?.formula?.mix ?? []).filter((m) => m.sharePercent > 0);
  if (!saved?.formula || mix.length === 0)
    return jsonError('MIX_NOT_SET', 'আগে এই দলের খাবারের মিশ্রণ ঠিক করুন।', 422);

  const eligible = await eligibleFormulaAnimals(
    cid,
    farm.id,
    MIX_GROUPS[grp].stages,
    saved as unknown as Parameters<typeof eligibleFormulaAnimals>[3]
  );
  const feed = createPrismaFeedStore();
  const breedGroup = saved.params?.breedGroup ?? 'CROSSBRED';
  const animals: {
    animalId: string;
    label: string;
    mixKgPerDay: number;
    roughageKgPerDay: number;
    dmKgPerDay: number | null;
    targetDmKgPerDay: number | null;
    roughagePercentDm: number | null;
    nutrients: { nutrient: string; nameBn: string; unit: string; achieved: number | null; min: number | null; max: number | null; status: CheckStatus }[];
    belowCount: number;
    aboveCount: number;
    status: 'OK' | 'LOW' | 'HIGH' | 'NOT_CHECKED';
    reasonBn: string | null;
  }[] = [];

  for (const a of saved.formula.animals ?? []) {
    const dt = saved.detail?.find((x) => x.animalId === a.animalId);
    const label = dt?.label ?? a.label ?? a.animalId.slice(-6);
    const roughageKg = r3((a.roughage ?? []).reduce((s, r) => s + r.asFedKg, 0));
    const base = {
      animalId: a.animalId,
      label,
      mixKgPerDay: r2(a.mixKgPerDay),
      roughageKgPerDay: roughageKg,
    };
    const notChecked = (reasonBn: string) => ({
      ...base,
      dmKgPerDay: null,
      targetDmKgPerDay: null,
      roughagePercentDm: null,
      nutrients: [],
      belowCount: 0,
      aboveCount: 0,
      status: 'NOT_CHECKED' as const,
      reasonBn,
    });
    if (!eligible.has(a.animalId)) {
      animals.push(notChecked('এই প্রাণীর তথ্য বদলেছে — মিশ্রণটি আবার হিসাব করুন।'));
      continue;
    }
    const purpose =
      dt?.purpose ??
      (dt?.stage === 'DRY' ? 'DRY_OPEN' : dt?.stage ? STAGE_PURPOSE[dt.stage] : undefined);
    if (!purpose || !dt?.weightKg) {
      animals.push(notChecked('ওজন বা দলের তথ্য নেই — মিশ্রণটি আবার হিসাব করুন।'));
      continue;
    }
    const byCode = new Map<string, number>();
    for (const m of mix)
      byCode.set(m.code, (byCode.get(m.code) ?? 0) + r3((a.mixKgPerDay * m.sharePercent) / 100));
    for (const r of a.roughage ?? []) byCode.set(r.code, (byCode.get(r.code) ?? 0) + r3(r.asFedKg));
    const amounts = [...byCode.entries()]
      .map(([code, asFedKgPerDay]) => ({ code, asFedKgPerDay: r3(asFedKgPerDay) }))
      .filter((x) => x.asFedKgPerDay > 0);
    if (amounts.length === 0) {
      animals.push(notChecked('এই প্রাণীর জন্য মিশ্রণে কোনো খাবার নেই।'));
      continue;
    }
    const milk = purpose === 'DAIRY' ? dt.milkKgPerDay : null;
    const res = await analyzeFarmRation(
      feed,
      {
        animal: {
          purpose,
          breedGroup,
          bodyWeightKg: dt.weightKg,
          ...(dt.ageMonths !== undefined ? { ageMonths: dt.ageMonths } : {}),
          ...(milk !== null && milk !== undefined ? { milkKgPerDay: milk } : {}),
          ...(dt.gestationDay !== undefined ? { gestationDay: dt.gestationDay } : {}),
          ...(purpose === 'FATTENING' && saved.params?.targetAdgKg !== undefined
            ? { targetAdgKg: saved.params.targetAdgKg }
            : {}),
        },
        ingredientCodes: amounts.map((x) => x.code),
        libraryOnly: true,
      },
      amounts
    );
    if (!res.ok) {
      if (res.reason === 'NO_ACTIVE_REQUIREMENT_SET')
        return jsonError(
          'NO_ACTIVE_REQUIREMENT_SET',
          'রেশন হিসাব এখনও চালু হয়নি। অনুগ্রহ করে পরে চেষ্টা করুন।',
          503
        );
      if (res.reason === 'INVALID_ACTIVE_REQUIREMENT_SET')
        return jsonError('REQUIREMENT_SET_INVALID', 'রেশন হিসাব সাময়িকভাবে অনুপলব্ধ।', 503);
      animals.push(notChecked('এই প্রাণীর খাবার হিসাব করা যায়নি — মিশ্রণটি আবার হিসাব করুন।'));
      continue;
    }
    const nutrients = res.analysis.nutrients.map((n) => ({
      nutrient: n.nutrient,
      nameBn: NUTRIENT_BN[n.nutrient]?.nameBn ?? n.nutrient,
      unit: NUTRIENT_BN[n.nutrient]?.unit ?? '',
      achieved: n.achieved === null ? null : r2(n.achieved),
      min: n.min === null ? null : r2(n.min),
      max: n.max === null ? null : r2(n.max),
      status: CHECK_STATUS[n.status] ?? 'UNKNOWN',
    }));
    const low = nutrients.filter((n) => n.status === 'LOW');
    const high = nutrients.filter((n) => n.status === 'HIGH');
    const unknown = nutrients.filter((n) => n.status === 'UNKNOWN');
    const reasonBn =
      low.length > 0 || high.length > 0
        ? [
            ...low.map((n) => `${n.nameBn} কম`),
            ...high.map((n) => `${n.nameBn} বেশি`),
          ].join(', ')
        : unknown.length > 0
          ? `${unknown.map((n) => n.nameBn).join(', ')}-এর তথ্য নেই।`
          : null;
    animals.push({
      ...base,
      dmKgPerDay: r2(res.analysis.dmKgPerDay),
      targetDmKgPerDay: r2(res.analysis.targetDmKgPerDay),
      roughagePercentDm: r2(res.analysis.roughagePercentDm),
      nutrients,
      belowCount: low.length,
      aboveCount: high.length,
      status: low.length > 0 ? 'LOW' : high.length > 0 ? 'HIGH' : unknown.length > 0 ? 'NOT_CHECKED' : 'OK',
      reasonBn,
    });
  }

  // The animals that need the farmer's attention first (lowest first), then the ones with no data, then the fine ones.
  const rank = (s: string): number => (s === 'LOW' ? 0 : s === 'HIGH' ? 1 : s === 'NOT_CHECKED' ? 2 : 3);
  animals.sort((x, y) => rank(x.status) - rank(y.status) || y.belowCount - x.belowCount);

  const nutrientRows = new Map<string, { sum: number; n: number; minSum: number; minN: number; maxSum: number; maxN: number; low: number; high: number; unknown: number }>();
  for (const a of animals) {
    for (const n of a.nutrients) {
      const acc = nutrientRows.get(n.nutrient) ?? { sum: 0, n: 0, minSum: 0, minN: 0, maxSum: 0, maxN: 0, low: 0, high: 0, unknown: 0 };
      if (n.achieved !== null) {
        acc.sum += n.achieved;
        acc.n += 1;
      }
      if (n.min !== null) {
        acc.minSum += n.min;
        acc.minN += 1;
      }
      if (n.max !== null) {
        acc.maxSum += n.max;
        acc.maxN += 1;
      }
      if (n.status === 'LOW') acc.low += 1;
      if (n.status === 'HIGH') acc.high += 1;
      if (n.status === 'UNKNOWN') acc.unknown += 1;
      nutrientRows.set(n.nutrient, acc);
    }
  }
  const groupAvg = [...nutrientRows.entries()].map(([nutrient, a]) => ({
    nutrient,
    nameBn: NUTRIENT_BN[nutrient]?.nameBn ?? nutrient,
    unit: NUTRIENT_BN[nutrient]?.unit ?? '',
    avg: a.n > 0 ? r2(a.sum / a.n) : null,
    min: a.minN > 0 ? r2(a.minSum / a.minN) : null,
    max: a.maxN > 0 ? r2(a.maxSum / a.maxN) : null,
    lowCount: a.low,
    highCount: a.high,
    unknownCount: a.unknown,
  }));

  return jsonOk({
    farm,
    group: grp,
    groupLabelBn: MIX_GROUPS[grp].labelBn,
    tier: saved.tier ?? null,
    tierLabelBn:
      saved.tier && (TIERS as readonly string[]).includes(saved.tier)
        ? TIER_BN[saved.tier as Tier]
        : null,
    savedAt: saved.savedAt ?? null,
    /** true = the saved mix or its inputs have changed since it was worked out; the app offers "আবার হিসাব করুন". */
    needsReview: !eligible.size,
    recipe: mix.map((m) => ({
      code: m.code,
      nameBn: m.nameBn,
      sharePercent: m.sharePercent,
    })),
    animals,
    groupAvg,
    summary: {
      animals: animals.length,
      checked: animals.filter((x) => x.status !== 'NOT_CHECKED').length,
      ok: animals.filter((x) => x.status === 'OK').length,
      low: animals.filter((x) => x.status === 'LOW').length,
      high: animals.filter((x) => x.status === 'HIGH').length,
      notChecked: animals.filter((x) => x.status === 'NOT_CHECKED').length,
      belowTotal: animals.reduce((s, x) => s + x.belowCount, 0),
      aboveTotal: animals.reduce((s, x) => s + x.aboveCount, 0),
    },
    noticeBn: 'এটি রোগ নির্ণয় নয় — খাবারের হিসাব মাত্র।',
  });
}
