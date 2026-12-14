/**
 * Use-case layer for the Qurbani fattening project: three packages (high / medium / low) for one animal,
 * each with the projected weight, meat, cost (feed + medicine) and the ration that gets it there.
 */
import {
  campaignWindow,
  costAndMargin,
  growthBreedOrFallback,
  estimateWeightFromTape,
  projectPackage,
  QURBANI_PACKAGE_KEYS,
  validateTape,
  type BreedGroup,
  type CampaignWindow,
  type GrowthBreed,
  type GrowthPoint,
  type PackageProjection,
  type QurbaniConfig,
  type QurbaniPackageKey,
  type Range,
  type RationTier,
  type RationLine,
  type FormulationResult,
  type TapeEstimate,
  type NutritionComparison,
} from '../core/index.js';

import { classifyIngredient } from '../core/adapter.js';
import type { MealPlan, RationNotice, SafetyReport } from '../core/meals.js';
import {
  generateRationOptions,
  type CustomIngredientInput,
  type FarmIngredientSupply,
  type FeedStore,
} from './feed-formulation.service.js';

export interface QurbaniStore {
  /** The stored config merged over the defaults (never null). */
  getConfig(): Promise<QurbaniConfig>;
}

export interface QurbaniRequestInput {
  /** Current live weight, kg (own scale, or the tape estimate). */
  weightKg: number;
  breedGroup: BreedGroup;
  /** Finer breed group for weight-dependent gain. Absent = derived from `breedGroup`. */
  growthBreed?: GrowthBreed | undefined;
  ageMonths?: number | undefined;
  ingredientCodes: string[];
  /** Build only this package (the one the farmer chose). Absent = all three. */
  packageKey?: QurbaniPackageKey | undefined;
  /** Simple per-feed answers: own stock / may need to buy / wants to use more. No prices or quantities are asked. */
  choices?: Record<string, FeedChoice> | undefined;
  customIngredients?: CustomIngredientInput[] | undefined;
  supply?: Record<string, FarmIngredientSupply> | undefined;
  farmerPrices?: Record<string, number> | undefined;
  preferredCodes?: string[] | undefined;
  limitedCodes?: string[] | undefined;
  excludedCodes?: string[] | undefined;
  regionKey?: string | undefined;
  now?: Date | undefined;
}

export interface FeedChoice {
  /** "নিজের মজুতে আছে" — free for the farmer, used first. */
  own?: boolean | undefined;
  /** "বাইরে থেকে কিনতে হতে পারে" — may be bought at the approved market price. */
  buy?: boolean | undefined;
  /** "বেশি ব্যবহার করতে চাই" — the ration leans towards it. */
  prefer?: boolean | undefined;
  /** "কম ব্যবহার করতে চাই" — the ration leans away from it. Not together with `prefer`. */
  limit?: boolean | undefined;
}

/** Engine breed group (two values) for a growth breed. */
export const engineBreedGroupOf = (b: GrowthBreed): BreedGroup => (b === 'HOLSTEIN_CROSS' || b === 'JERSEY_CROSS' ? 'EXOTIC' : 'CROSSBRED');
/** Growth breed from the two-value engine group when the app sent no finer breed. */
export const growthBreedOf = (g: BreedGroup): GrowthBreed => (g === 'EXOTIC' ? 'HOLSTEIN_CROSS' : 'CROSSBRED');

/** Own stock is treated as plentiful (kg as-fed per day for one animal). */
const OWN_PLENTY_KG_PER_DAY = 30;
/** Stand-in value (BDT/kg) for own stock that has no approved market price. */
const NOMINAL_OWN_VALUE_TK_PER_KG = 1;

export function choicesToSupply(choices: Record<string, FeedChoice> | undefined): {
  supply: Record<string, FarmIngredientSupply>;
  preferred: string[];
  limited: string[];
} {
  const supply: Record<string, FarmIngredientSupply> = {};
  const preferred: string[] = [];
  const limited: string[] = [];
  for (const [code, c] of Object.entries(choices ?? {})) {
    if (c.prefer) preferred.push(code);
    else if (c.limit) limited.push(code);
    if (c.own) supply[code] = { ownKgPerDay: OWN_PLENTY_KG_PER_DAY, canPurchase: c.buy === true };
  }
  return { supply, preferred, limited };
}

export interface QurbaniPackageResult {
  key: QurbaniPackageKey;
  nameBn: string;
  descriptionBn: string;
  /** Mean daily gain over the whole period for this animal (weight- and breed-dependent). */
  adgKgPerDay: Range;
  /** Gain at today's weight, before the adaptation period. */
  adgNowKgPerDay: Range;
  tier: RationTier;
  projection: PackageProjection;
  /** Feed cost for the whole period, BDT (cash). */
  feedCostTk: number;
  feedCostPerDayTk: number;
  totalCostTk: Range;
  /** Meat value minus total cost, as a range. Other costs (labour, buying the animal) are not included. */
  marginTk: Range;
  ration: {
    status: FormulationResult['status'];
    lines: RationLine[];
    totals: FormulationResult['totals'];
    shortfalls: FormulationResult['shortfalls'];
    warnings: FormulationResult['warnings'];
  } | null;
  /** Morning / noon / evening split, acidosis summary and short notices of the package ration. */
  meals: MealPlan | null;
  safety: SafetyReport | null;
  notices: RationNotice[];
  /** "খাদ্য ও পুষ্টি": the ration's nutrients against the admin standard (min / ideal / max). */
  nutrition: NutritionComparison | null;
  /** Mandatory ingredients the admin required for this package. */
  mandatory: { code: string; nameBn: string; minPercentDm: number; used: boolean }[];
  /** Selected feeds that have no approved price (and no own stock) and were left out. */
  unpricedBn: string[];
  notes: string[];
}

export type QurbaniFailure =
  | { ok: false; reason: 'CAMPAIGN_CLOSED'; window: CampaignWindow; nameBn: string }
  | { ok: false; reason: 'INVALID_INPUT'; problems: string[] }
  | { ok: false; reason: 'NO_INGREDIENTS_SELECTED' }
  | { ok: false; reason: 'STRAW_REQUIRED' }
  | { ok: false; reason: 'NO_ACTIVE_REQUIREMENT_SET' }
  | { ok: false; reason: 'INVALID_ACTIVE_REQUIREMENT_SET'; problems: string[] };

export interface QurbaniSuccess {
  ok: true;
  campaign: { nameBn: string; window: CampaignWindow };
  weightKg: number;
  growthBreed: GrowthBreed;
  growthBreedBn: string;
  weightErrorPercent: number;
  meatYieldPercent: Range;
  meatPriceTkPerKg: Range;
  packages: QurbaniPackageResult[];
}

/** Public campaign info for the app (name, dates, tape guide numbers, package labels). */
export function describeCampaign(config: QurbaniConfig, now: Date) {
  return {
    nameBn: config.nameBn,
    window: campaignWindow(config, now),
    weightErrorPercent: config.weightErrorPercent,
    meatYieldPercent: config.meatYieldPercent,
    meatPriceTkPerKg: config.meatPriceTkPerKg,
    growthBreeds: Object.entries(config.growth.breeds).map(([key, b]) => ({ key, nameBn: b.nameBn, matureWeightKg: b.matureWeightKg })),
    packages: QURBANI_PACKAGE_KEYS.map((k) => ({
      key: k,
      nameBn: config.packages[k].nameBn,
      descriptionBn: config.packages[k].descriptionBn,
      adgKgPerDay: config.packages[k].adgKgPerDay,
      medicineMonthlyTk: config.packages[k].medicineMonthlyTk,
    })),
  };
}

export function tapeWeight(config: QurbaniConfig, heartGirthCm: number, bodyLengthCm: number): { ok: true; estimate: TapeEstimate } | { ok: false; problems: string[] } {
  const problems = validateTape(heartGirthCm, bodyLengthCm);
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, estimate: estimateWeightFromTape(heartGirthCm, bodyLengthCm, config) };
}

export async function generateQurbaniPackages(feed: FeedStore, store: QurbaniStore, input: QurbaniRequestInput): Promise<QurbaniSuccess | QurbaniFailure> {
  const config = await store.getConfig();
  const now = input.now ?? new Date();
  const window = campaignWindow(config, now);
  if (!window.open || window.daysToEnd === null) return { ok: false, reason: 'CAMPAIGN_CLOSED', window, nameBn: config.nameBn };
  if (!(input.weightKg >= 80 && input.weightKg <= 900)) return { ok: false, reason: 'INVALID_INPUT', problems: ['weightKg must be between 80 and 900'] };
  if (input.ingredientCodes.length === 0 && (input.customIngredients?.length ?? 0) === 0) return { ok: false, reason: 'NO_INGREDIENTS_SELECTED' };

  const days = window.daysToEnd;
  const growthBreed = growthBreedOrFallback(config.growth, input.growthBreed ?? growthBreedOf(input.breedGroup));
  const engineBreed = input.growthBreed ? engineBreedGroupOf(input.growthBreed) : input.breedGroup;
  const packages: QurbaniPackageResult[] = [];
  const records = await feed.listIngredientRecords();
  const nameOf = (code: string): string => {
    const r = records.find((x) => x.ingredientCode === code);
    return r?.nameBn ?? r?.localNamesBn?.[0] ?? code;
  };
  const classOf = (code: string) => {
    const r = records.find((x) => x.ingredientCode === code);
    return r ? classifyIngredient(code, r.dmPercent, r.cpPercent, r.ndfPercent) : classifyIngredient(code, 90);
  };
  const keys = input.packageKey ? [input.packageKey] : QURBANI_PACKAGE_KEYS;
  const mapped = choicesToSupply(input.choices);
  const supplyAll = { ...mapped.supply, ...(input.supply ?? {}) };
  const preferredAll = [...new Set([...mapped.preferred, ...(input.preferredCodes ?? [])])];
  const limitedAll = [...new Set([...mapped.limited, ...(input.limitedCodes ?? [])])].filter((c) => !preferredAll.includes(c));

  for (const key of keys) {
    const pk = config.packages[key];
    if (pk.requireDryRoughage && !input.ingredientCodes.some((c) => classOf(c) === 'DRY_ROUGHAGE')) {
      return { ok: false, reason: 'STRAW_REQUIRED' };
    }
    const projection = projectPackage(config, key, input.weightKg, days, growthBreed);
    const excluded = new Set(input.excludedCodes ?? []);
    const notes: string[] = [];

    // Resolve mandatory entries; a class entry becomes the cheapest priced feed of that class.
    const prices = await feed.listMainPrices(input.regionKey);
    const priceOf = (code: string): number | undefined => prices.find((p) => p.code === code && p.approved)?.priceTkPerKg;
    const mandatory: { code: string; nameBn: string; minPercentDm: number }[] = [];
    for (const m of pk.mandatory) {
      if (m.klass === 'COMPOUND_FEED') {
        const pool = records
          .filter((r) => classOf(r.ingredientCode) === 'COMPOUND_FEED' && priceOf(r.ingredientCode) !== undefined && !excluded.has(r.ingredientCode))
          .sort((a, b) => {
            const sa = input.ingredientCodes.includes(a.ingredientCode) ? 0 : 1;
            const sb = input.ingredientCodes.includes(b.ingredientCode) ? 0 : 1;
            return sa - sb || (priceOf(a.ingredientCode) ?? 0) - (priceOf(b.ingredientCode) ?? 0);
          });
        const pick = pool[0];
        if (pick) mandatory.push({ code: pick.ingredientCode, nameBn: m.labelBn ?? nameOf(pick.ingredientCode), minPercentDm: m.minPercentDm });
        else notes.push('কোম্পানির দানাদার খাবারের দাম এখনও অ্যাডমিন নির্ধারণ করেননি।');
      } else if (!excluded.has(m.code)) {
        mandatory.push({ code: m.code, nameBn: nameOf(m.code), minPercentDm: m.minPercentDm });
      }
    }
    const codes = [...new Set([...input.ingredientCodes, ...mandatory.map((m) => m.code)])];
    // Own stock with no market price still needs a small positive value so the optimiser keeps a sane scale.
    const supplyPkg: Record<string, FarmIngredientSupply> = {};
    for (const [code, sup] of Object.entries(supplyAll)) {
      const noValue = sup.ownValueTkPerKg === undefined && priceOf(code) === undefined;
      supplyPkg[code] = noValue ? { ...sup, ownValueTkPerKg: NOMINAL_OWN_VALUE_TK_PER_KG } : sup;
    }

    const options = await generateRationOptions(feed, {
      animal: {
        purpose: 'FATTENING',
        breedGroup: engineBreed,
        bodyWeightKg: projection.averageWeightKg,
        ...(input.ageMonths !== undefined ? { ageMonths: input.ageMonths } : {}),
        targetAdgKg: projection.midAdgKgPerDay,
      },
      ingredientCodes: codes,
      libraryOnly: true,
      ...(input.customIngredients ? { customIngredients: input.customIngredients } : {}),
      ...(Object.keys(supplyPkg).length > 0 ? { supply: supplyPkg } : {}),
      ...(input.farmerPrices ? { farmerPrices: input.farmerPrices } : {}),
      ...(preferredAll.length > 0 ? { preferredCodes: preferredAll } : {}),
      ...(limitedAll.length > 0 ? { limitedCodes: limitedAll } : {}),
      ...(input.excludedCodes ? { excludedCodes: input.excludedCodes } : {}),
      ...(mandatory.length > 0 ? { requiredMinPercentDm: Object.fromEntries(mandatory.map((m) => [m.code, m.minPercentDm])) } : {}),
      ...(input.regionKey !== undefined ? { regionKey: input.regionKey } : {}),
      now,
    });
    if (!options.ok) {
      if (options.reason === 'NO_ACTIVE_REQUIREMENT_SET') return { ok: false, reason: 'NO_ACTIVE_REQUIREMENT_SET' };
      if (options.reason === 'INVALID_ACTIVE_REQUIREMENT_SET') return { ok: false, reason: 'INVALID_ACTIVE_REQUIREMENT_SET', problems: options.problems };
      if (options.reason === 'NO_INGREDIENTS_SELECTED') return { ok: false, reason: 'NO_INGREDIENTS_SELECTED' };
      return { ok: false, reason: 'INVALID_INPUT', problems: options.problems };
    }

    const tier = options.rations.rations.find((r) => r.tier === pk.tier);
    const result = tier?.result;
    const usable = result !== undefined && result.lines.length > 0;
    const feedCostPerDayTk = usable ? Math.round(result.totals.costTk * 100) / 100 : 0;
    const feedCostTk = Math.round(feedCostPerDayTk * days);
    const money = costAndMargin(projection, feedCostTk);

    const unpricedBn = options.prices.missingCodes.filter((c) => !(supplyAll[c]?.ownKgPerDay)).map(nameOf);
    if (unpricedBn.length > 0) notes.push(`এই খাবারের বাজারদর নেই, তাই হিসাবে ধরা হয়নি: ${unpricedBn.join(', ')}। নিজের মজুতে থাকলে "নিজের মজুতে আছে" চিহ্ন দিন।`);
    const hasConcentrate = codes.some((c) => !['GREEN_FODDER', 'DRY_ROUGHAGE', 'SILAGE'].includes(classOf(c)));
    if (!usable) {
      notes.push(
        hasConcentrate
          ? 'এই প্যাকেজের রেশন তৈরি করা যায়নি — আরও খাবার বাছুন (ঘাস, খড় ও দানাদার মিলিয়ে)।'
          : 'শুধু ঘাস-খড় দিয়ে মোটাতাজা রেশন হয় না — অন্তত একটি দানাদার খাবার (ভুসি, কুঁড়া, খৈল বা কোম্পানির খাবার) বাছুন।',
      );
    }
    else if (result.status !== 'OPTIMAL') notes.push('সব পুষ্টি চাহিদা পূরণ হয়নি — ঘাটতির তালিকা দেখুন, আরও খাবার যোগ করলে ভালো হবে।');
    if (usable && days < 45 && projection.adgKgPerDay.max >= 1) notes.push('সময় কম, তাই এই হারে ওজন বাড়া কঠিন হতে পারে।');
    if (projection.growth?.nearMatureWeight) notes.push('গরুর ওজন এই জাতের পূর্ণ ওজনের কাছাকাছি, তাই বেশি খাওয়ালেও ওজন সামান্যই বাড়বে।');

    const used = new Set(result?.lines.map((l) => l.code) ?? []);
    packages.push({
      key,
      nameBn: pk.nameBn,
      descriptionBn: pk.descriptionBn,
      adgKgPerDay: projection.adgKgPerDay,
      adgNowKgPerDay: projection.growth?.adgNowKgPerDay ?? projection.adgKgPerDay,
      tier: pk.tier,
      projection,
      feedCostTk,
      feedCostPerDayTk,
      ...money,
      ration: usable
        ? { status: result.status, lines: result.lines, totals: result.totals, shortfalls: result.shortfalls, warnings: result.warnings }
        : null,
      meals: usable ? tier?.meals ?? null : null,
      safety: usable ? tier?.safety ?? null : null,
      notices: usable ? tier?.notices ?? [] : [],
      nutrition: usable ? options.nutrition[pk.tier] ?? null : null,
      mandatory: mandatory.map((m) => ({ code: m.code, nameBn: m.nameBn, minPercentDm: m.minPercentDm, used: used.has(m.code) })),
      unpricedBn,
      notes,
    });
  }

  return {
    ok: true,
    campaign: { nameBn: config.nameBn, window },
    weightKg: input.weightKg,
    growthBreed,
    growthBreedBn: config.growth.breeds[growthBreed]?.nameBn ?? growthBreed,
    weightErrorPercent: config.weightErrorPercent,
    meatYieldPercent: config.meatYieldPercent,
    meatPriceTkPerKg: config.meatPriceTkPerKg,
    packages,
  };
}

export interface QurbaniOverview {
  ok: true;
  campaign: { nameBn: string; window: CampaignWindow };
  weightKg: number;
  growthBreed: GrowthBreed;
  growthBreedBn: string;
  matureWeightKg: number;
  meatYieldPercent: Range;
  meatPriceTkPerKg: Range;
  /** Meat in the animal today (weight × yield) and what it would fetch at today's per-kg price. */
  current: { meatKg: Range; meatValueTk: Range };
  packages: {
    key: QurbaniPackageKey;
    nameBn: string;
    descriptionBn: string;
    /** Mean daily gain over the period for this animal. */
    adgKgPerDay: Range;
    adgNowKgPerDay: Range;
    /** Weight every ~30 days (min..max). */
    monthly: GrowthPoint[];
    nearMatureWeight: boolean;
    projection: PackageProjection;
    /** Feeds that must be fed (and bought) in this package. */
    mandatory: { nameBn: string; minPercentDm: number }[];
    requireDryRoughage: boolean;
  }[];
}

/** The three packages with no feed chosen yet: weight, meat and money at Eid, medicine cost, compulsory feeds. */
export async function describeQurbaniPackages(feed: FeedStore, store: QurbaniStore, input: { weightKg: number; growthBreed?: GrowthBreed | undefined; now?: Date | undefined }): Promise<QurbaniOverview | QurbaniFailure> {
  const config = await store.getConfig();
  const window = campaignWindow(config, input.now ?? new Date());
  if (!window.open || window.daysToEnd === null) return { ok: false, reason: 'CAMPAIGN_CLOSED', window, nameBn: config.nameBn };
  if (!(input.weightKg >= 80 && input.weightKg <= 900)) return { ok: false, reason: 'INVALID_INPUT', problems: ['weightKg must be between 80 and 900'] };
  const records = await feed.listIngredientRecords();
  const nameOf = (code: string): string => {
    const r = records.find((x) => x.ingredientCode === code);
    return r?.nameBn ?? r?.localNamesBn?.[0] ?? code;
  };
  const days = window.daysToEnd;
  const growthBreed = growthBreedOrFallback(config.growth, input.growthBreed);
  const meatKg = {
    min: Math.round(((input.weightKg * config.meatYieldPercent.min) / 100) * 10) / 10,
    max: Math.round(((input.weightKg * config.meatYieldPercent.max) / 100) * 10) / 10,
  };
  return {
    ok: true,
    campaign: { nameBn: config.nameBn, window },
    weightKg: input.weightKg,
    growthBreed,
    growthBreedBn: config.growth.breeds[growthBreed]?.nameBn ?? growthBreed,
    matureWeightKg: config.growth.breeds[growthBreed]!.matureWeightKg,
    meatYieldPercent: config.meatYieldPercent,
    meatPriceTkPerKg: config.meatPriceTkPerKg,
    current: {
      meatKg,
      meatValueTk: { min: Math.round(meatKg.min * config.meatPriceTkPerKg.min), max: Math.round(meatKg.max * config.meatPriceTkPerKg.max) },
    },
    packages: QURBANI_PACKAGE_KEYS.map((key) => {
      const pk = config.packages[key];
      const projection = projectPackage(config, key, input.weightKg, days, growthBreed);
      return {
        key,
        nameBn: pk.nameBn,
        descriptionBn: pk.descriptionBn,
        adgKgPerDay: projection.adgKgPerDay,
        adgNowKgPerDay: projection.growth?.adgNowKgPerDay ?? projection.adgKgPerDay,
        monthly: projection.growth?.monthly ?? [],
        nearMatureWeight: projection.growth?.nearMatureWeight ?? false,
        projection,
        mandatory: pk.mandatory.map((m) => ({ nameBn: m.klass ? (m.labelBn ?? nameOf(m.code)) : nameOf(m.code), minPercentDm: m.minPercentDm })),
        requireDryRoughage: pk.requireDryRoughage === true,
      };
    }),
  };
}
