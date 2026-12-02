import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { createPrismaWeightStore, gateWeight } from '../../animal-weight/index.js';
import { buildBatchChart, buildGroupFormula, type GroupAnimalInput } from '../../feed-formulation/core/group-mix.js';
import type { FeedingPurpose } from '../../feed-formulation/core/requirement.js';
import { loadFarmLibrary } from '../../feed-formulation/service/farm-library.js';
import { createPrismaFeedStore } from '../../feed-formulation/service/feed-store.prisma.js';
import { generateRationOptions, type RationRequestInput } from '../../feed-formulation/service/feed-formulation.service.js';

/** Production stage of an animal (Animal.stage) -> the feeding purpose the ration engine understands. */
const STAGE_PURPOSE: Record<string, FeedingPurpose> = {
  DAIRY_MILKING: 'DAIRY',
  DRY: 'DRY_PREGNANT',
  CLOSE_UP: 'DRY_PREGNANT',
  HEIFER: 'HEIFER',
  CALF: 'CALF',
  FATTENING: 'FATTENING',
};

/** DRAFT: one request works out at most this many animals (each is a full optimisation). */
const MAX_ANIMALS = 60;

const bodySchema = z
  .object({
    farmId: z.string().min(1),
    stage: z.string().min(1).max(16),
    tier: z.enum(['ECONOMY', 'BALANCED', 'HIGH']).optional(),
    breedGroup: z.enum(['CROSSBRED', 'EXOTIC']).default('CROSSBRED'),
    /** Average milk of the group, kg/day (milking cows only). */
    milkKgPerDay: z.number().min(0).max(60).optional(),
    /** Target daily gain, kg (fattening / growing groups). */
    targetAdgKg: z.number().min(0).max(2).optional(),
    batchKg: z.number().positive().max(100000).optional(),
    batchDays: z.number().positive().max(366).optional(),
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
  const purpose = STAGE_PURPOSE[d.stage];
  if (!purpose) return jsonError('STAGE_NOT_SUPPORTED', 'এই শ্রেণির জন্য সেকশন-ফর্মুলা এখনো নেই।', 422);
  const cid = auth.ctx.customerProfileId;
  const prisma = getPrisma();

  const farm = await prisma.farm.findFirst({ where: { id: d.farmId, customerId: cid, active: true }, select: { id: true, name: true } });
  if (!farm) return jsonError('FARM_NOT_FOUND', 'সেকশনটি পাওয়া যায়নি।', 404);

  const lib = await loadFarmLibrary(cid);
  if (lib.codes.size === 0) {
    return jsonError('FARM_LIBRARY_EMPTY', 'আগে খামারের খাদ্য-ভাণ্ডারে খাবার যোগ করুন।', 422);
  }

  const animals = await prisma.animal.findMany({
    where: { ownerId: cid, farmId: farm.id, deletedAt: null, status: 'ACTIVE', stage: d.stage },
    orderBy: { createdAt: 'asc' },
    take: MAX_ANIMALS + 1,
    select: { id: true, name: true, tagNumber: true, dateOfBirth: true },
  });
  if (animals.length === 0) return jsonError('NO_ANIMALS', 'এই সেকশনের এই শ্রেণিতে কোনো পশু নেই।', 422);
  if (animals.length > MAX_ANIMALS) return jsonError('TOO_MANY_ANIMALS', `একসাথে সর্বোচ্চ ${MAX_ANIMALS}টি পশুর হিসাব করা যায়।`, 422);

  const feed = createPrismaFeedStore();
  const weights = createPrismaWeightStore();
  const inputs: GroupAnimalInput[] = [];
  const skipped: { animalId: string; label: string; messageBn: string }[] = [];
  const labelOf = (a: (typeof animals)[number]): string => a.tagNumber ?? a.name ?? a.id.slice(-6);
  const custom = lib.list.custom;
  let tierUsed: 'ECONOMY' | 'BALANCED' | 'HIGH' | null = d.tier ?? null;

  for (const a of animals) {
    const label = labelOf(a);
    const gate = await gateWeight(weights, cid, a.id, purpose === 'FATTENING' ? 'FATTENING' : 'FEED', new Date());
    if (!gate.ok) {
      skipped.push({ animalId: a.id, label, messageBn: gate.messageBn });
      continue;
    }
    const ageMonths = a.dateOfBirth ? Math.max(0, Math.floor((Date.now() - a.dateOfBirth.getTime()) / (30.4375 * 86_400_000))) : undefined;
    const input: RationRequestInput = {
      animal: {
        purpose,
        breedGroup: d.breedGroup,
        bodyWeightKg: gate.weight.kg,
        ...(ageMonths !== undefined ? { ageMonths } : {}),
        ...(purpose === 'DAIRY' && d.milkKgPerDay !== undefined ? { milkKgPerDay: d.milkKgPerDay } : {}),
        ...(d.targetAdgKg !== undefined ? { targetAdgKg: d.targetAdgKg } : {}),
      },
      ingredientCodes: [...lib.codes],
      libraryOnly: true,
      ...(custom.length > 0 ? { customIngredients: custom } : {}),
      ...(lib.list.preferred.length > 0 ? { preferredCodes: lib.list.preferred } : {}),
      ...(lib.list.limited.length > 0 ? { limitedCodes: lib.list.limited } : {}),
    };
    const options = await generateRationOptions(feed, input);
    if (!options.ok) {
      skipped.push({ animalId: a.id, label, messageBn: 'এই পশুর রেশন তৈরি করা যায়নি।' });
      continue;
    }
    // One tier for the whole section: the farmer's choice, else the first animal's recommended tier.
    tierUsed ??= options.rations.recommended ?? options.rations.rations.find((r) => r.qualified)?.tier ?? null;
    const chosen = options.rations.rations.find((r) => r.tier === tierUsed);
    if (!chosen || !chosen.qualified || chosen.safety.blocked || chosen.result.lines.length === 0) {
      skipped.push({ animalId: a.id, label, messageBn: 'এই পশুর জন্য নিরাপদ রেশন পাওয়া যায়নি।' });
      continue;
    }
    inputs.push({ animalId: a.id, label, result: chosen.result });
  }

  const formula = buildGroupFormula(inputs);
  if (!formula) {
    return jsonError('NO_RATION', 'এই সেকশনের কোনো পশুর জন্য রেশন তৈরি করা যায়নি।', 422, { skipped });
  }
  const want = d.batchKg !== undefined ? { totalKg: d.batchKg } : d.batchDays !== undefined ? { days: d.batchDays } : null;
  const chart = want ? buildBatchChart(formula, want) : null;
  return jsonOk({ farm, stage: d.stage, tier: tierUsed, formula, chart, skipped });
}
