/**
 * Use-case layer for the Qurbani fattening project: three packages (high / medium / low) for one animal,
 * each with the projected weight, meat, cost (feed + medicine) and the ration that gets it there.
 */
import {
  campaignWindow,
  costAndMargin,
  estimateWeightFromTape,
  midAdg,
  projectPackage,
  QURBANI_PACKAGE_KEYS,
  validateTape,
  type BreedGroup,
  type CampaignWindow,
  type PackageProjection,
  type QurbaniConfig,
  type QurbaniPackageKey,
  type Range,
  type RationTier,
  type RationLine,
  type FormulationResult,
  type TapeEstimate,
} from '../core/index.js';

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
  ageMonths?: number | undefined;
  ingredientCodes: string[];
  customIngredients?: CustomIngredientInput[] | undefined;
  supply?: Record<string, FarmIngredientSupply> | undefined;
  farmerPrices?: Record<string, number> | undefined;
  preferredCodes?: string[] | undefined;
  excludedCodes?: string[] | undefined;
  regionKey?: string | undefined;
  now?: Date | undefined;
}

export interface QurbaniPackageResult {
  key: QurbaniPackageKey;
  nameBn: string;
  descriptionBn: string;
  adgKgPerDay: Range;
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
  /** Mandatory ingredients the admin required for this package. */
  mandatory: { code: string; minPercentDm: number; used: boolean }[];
  notes: string[];
}

export type QurbaniFailure =
  | { ok: false; reason: 'CAMPAIGN_CLOSED'; window: CampaignWindow; nameBn: string }
  | { ok: false; reason: 'INVALID_INPUT'; problems: string[] }
  | { ok: false; reason: 'NO_INGREDIENTS_SELECTED' }
  | { ok: false; reason: 'NO_ACTIVE_REQUIREMENT_SET' }
  | { ok: false; reason: 'INVALID_ACTIVE_REQUIREMENT_SET'; problems: string[] };

export interface QurbaniSuccess {
  ok: true;
  campaign: { nameBn: string; window: CampaignWindow };
  weightKg: number;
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
  const packages: QurbaniPackageResult[] = [];
  for (const key of QURBANI_PACKAGE_KEYS) {
    const pk = config.packages[key];
    const projection = projectPackage(config, key, input.weightKg, days);
    const excluded = new Set(input.excludedCodes ?? []);
    const mandatory = pk.mandatory.filter((m) => !excluded.has(m.code));
    const codes = [...new Set([...input.ingredientCodes, ...mandatory.map((m) => m.code)])];
    const notes: string[] = [];

    const options = await generateRationOptions(feed, {
      animal: {
        purpose: 'FATTENING',
        breedGroup: input.breedGroup,
        bodyWeightKg: projection.averageWeightKg,
        ...(input.ageMonths !== undefined ? { ageMonths: input.ageMonths } : {}),
        targetAdgKg: midAdg(config, key),
      },
      ingredientCodes: codes,
      ...(input.customIngredients ? { customIngredients: input.customIngredients } : {}),
      ...(input.supply ? { supply: input.supply } : {}),
      ...(input.farmerPrices ? { farmerPrices: input.farmerPrices } : {}),
      ...(input.preferredCodes ? { preferredCodes: input.preferredCodes } : {}),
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

    if (!usable) notes.push('এই প্যাকেজের রেশন তৈরি করা যায়নি — আরও খাবার বাছুন অথবা দাম যাচাই করুন।');
    else if (result.status !== 'OPTIMAL') notes.push('সব পুষ্টি চাহিদা পূরণ হয়নি — ঘাটতির তালিকা দেখুন, আরও খাবার যোগ করলে ভালো হবে।');
    if (usable && days < 45 && pk.adgKgPerDay.max >= 1) notes.push('সময় কম, তাই এই হারে ওজন বাড়া কঠিন হতে পারে।');

    const used = new Set(result?.lines.map((l) => l.code) ?? []);
    packages.push({
      key,
      nameBn: pk.nameBn,
      descriptionBn: pk.descriptionBn,
      adgKgPerDay: pk.adgKgPerDay,
      tier: pk.tier,
      projection,
      feedCostTk,
      feedCostPerDayTk,
      ...money,
      ration: usable
        ? { status: result.status, lines: result.lines, totals: result.totals, shortfalls: result.shortfalls, warnings: result.warnings }
        : null,
      mandatory: mandatory.map((m) => ({ code: m.code, minPercentDm: m.minPercentDm, used: used.has(m.code) })),
      notes,
    });
  }

  return {
    ok: true,
    campaign: { nameBn: config.nameBn, window },
    weightKg: input.weightKg,
    weightErrorPercent: config.weightErrorPercent,
    meatYieldPercent: config.meatYieldPercent,
    meatPriceTkPerKg: config.meatPriceTkPerKg,
    packages,
  };
}
