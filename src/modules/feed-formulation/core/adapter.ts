/** Maps knowledge-base feed ingredient rows (VkFeedIngredient) to the pure formulation input. */
import type { FarmSupply, FormulationIngredient, IngredientClass, NutrientKey } from './types.js';
import type { FeedingPurpose } from './requirement.js';

type Num = number | string | { toNumber(): number } | null | undefined;

export interface FeedIngredientRecord {
  ingredientCode: string;
  nameBn?: string | null;
  nameEn?: string | null;
  localNamesBn?: string[] | null;
  localNamesEn?: string[] | null;
  dmPercent: Num;
  cpPercent?: Num;
  tdnPercent?: Num;
  ndfPercent?: Num;
  caPercent?: Num;
  pPercent?: Num;
  meValueMjPerKg?: Num;
  avgPriceBdtPerKg?: Num;
  speciesRestrictions?: string[] | null;
  maxInclusionJson?: unknown;
  /** Overrides the built-in class map (used for the farmer's own / company feeds). */
  klass?: IngredientClass;
  /** Admin setting `selection: MANUAL` — the engine never adds it by itself, only when it is picked. */
  manualOnly?: boolean;
  /** Catalogue evidence status. Display only: the optimiser filters unverified rows out before it gets here. */
  verified?: boolean;
}

export interface AdapterContext {
  purpose: FeedingPurpose;
  /** code → price per kg as-fed, from the farmer / local vendor; wins over the catalogue average. */
  priceOverrides?: Record<string, number>;
  /** code → kg as-fed available per day for this animal (legacy single cap). */
  availableAsFedKg?: Record<string, number>;
  /** code → farm supply (own stock vs purchasable). Takes precedence over `availableAsFedKg`. */
  farmSupply?: Record<string, FarmSupply>;
  /** codes the farmer prefers (mild objective discount). */
  preferredCodes?: string[];
  /** codes the farmer wants to use less (mild objective penalty). */
  limitedCodes?: string[];
}

/** Class of the 24 seeded Bangladeshi ingredients (VkFeedIngredient has no category column yet). */
export const SEED_CLASS_MAP: Record<string, IngredientClass> = {
  BD_RICE_STRAW: 'DRY_ROUGHAGE',
  BD_WHEAT_STRAW: 'DRY_ROUGHAGE',
  BD_NAPIER_GRASS: 'GREEN_FODDER',
  BD_GERMAN_GRASS: 'GREEN_FODDER',
  BD_BANANA_STEM: 'GREEN_FODDER',
  BD_PARA_GRASS: 'GREEN_FODDER',
  BD_SORGHUM_GREEN: 'GREEN_FODDER',
  BD_MAIZE_GREEN: 'GREEN_FODDER',
  BD_BERMUDA_GRASS: 'GREEN_FODDER',
  BD_NATIVE_GRASS: 'GREEN_FODDER',
  BD_WHEAT_GRAIN: 'ENERGY_CONCENTRATE',
  BD_BROKEN_RICE: 'ENERGY_CONCENTRATE',
  BD_MAIZE_BRAN: 'BYPRODUCT',
  BD_DDGS: 'PROTEIN_CONCENTRATE',
  BD_RICE_POLISH: 'BYPRODUCT',
  BD_CHICKPEA_HUSK: 'DRY_ROUGHAGE',
  BD_FEED_ACI_CATTLE: 'COMPOUND_FEED',
  BD_FEED_PROVITA_CATTLE: 'COMPOUND_FEED',
  BD_FEED_LALTEER_CATTLE: 'COMPOUND_FEED',
  BD_FEED_FRESH_CATTLE: 'COMPOUND_FEED',
  BD_FEED_INDEX_CATTLE: 'COMPOUND_FEED',
  BD_WATER_HYACINTH: 'GREEN_FODDER',
  BD_SUGARCANE_TOPS: 'GREEN_FODDER',
  BD_MAIZE_SILAGE: 'SILAGE',
  BD_RICE_BRAN: 'BYPRODUCT',
  BD_WHEAT_BRAN: 'BYPRODUCT',
  BD_MAIZE_BROKEN: 'ENERGY_CONCENTRATE',
  BD_MOLASSES: 'ENERGY_CONCENTRATE',
  BD_MUSTARD_CAKE: 'PROTEIN_CONCENTRATE',
  BD_SOYBEAN_MEAL: 'PROTEIN_CONCENTRATE',
  BD_SESAME_CAKE: 'PROTEIN_CONCENTRATE',
  BD_FISH_MEAL: 'PROTEIN_CONCENTRATE',
  BD_COCONUT_CAKE: 'PROTEIN_CONCENTRATE',
  BD_GROUNDNUT_CAKE: 'PROTEIN_CONCENTRATE',
  BD_LINSEED_CAKE: 'PROTEIN_CONCENTRATE',
  BD_CATTLE_FEED_PELLET: 'COMPOUND_FEED',
  BD_DAIRY_FEED: 'COMPOUND_FEED',
  BD_SALT: 'MINERAL',
  BD_DCP: 'MINERAL',
  BD_CALCIUM: 'MINERAL',
  BD_MINERAL_MIX: 'MINERAL',
};

/** Fallback when the code is unknown: judge by composition. */
/** Public helper: the ingredient group used by the app's picker (same rule the engine uses). */
export function classifyIngredient(code: string, dm: Num, cp?: Num, ndf?: Num): IngredientClass {
  return SEED_CLASS_MAP[code] ?? guessClass(toNum(dm) ?? 0, toNum(cp), toNum(ndf));
}

function guessClass(dm: number, cp: number | undefined, ndf: number | undefined): IngredientClass {
  if (dm < 40) return 'GREEN_FODDER';
  if (ndf !== undefined && ndf >= 60) return 'DRY_ROUGHAGE';
  if (cp !== undefined && cp >= 25) return 'PROTEIN_CONCENTRATE';
  return 'ENERGY_CONCENTRATE';
}

const STAGES: Record<FeedingPurpose, string[]> = {
  DAIRY: ['EARLY_LACTATION', 'MID_LACTATION', 'LATE_LACTATION', 'LACTATING', 'LACTATION'],
  FATTENING: ['FATTENING'],
  GROWING: ['GROWING', 'HEIFER'],
  CALF: ['CALF', 'CALF_POST_WEANING', 'CALF_PRE_WEANING', 'GROWING'],
  DRY_PREGNANT: ['DRY', 'DRY_COW', 'DRY_PERIOD', 'PREGNANT', 'LATE_PREGNANT', 'LATE_PREGNANCY', 'TRANSITION'],
  DRY_OPEN: ['DRY', 'DRY_COW', 'DRY_PERIOD', 'MAINTENANCE'],
  HEIFER: ['HEIFER', 'GROWING', 'BREEDING'],
};

const toNum = (v: Num): number | undefined => {
  if (v === null || v === undefined) return undefined;
  const n = typeof v === 'object' ? v.toNumber() : Number(v);
  return Number.isFinite(n) ? n : undefined;
};

export interface AdaptResult {
  ingredients: FormulationIngredient[];
  skipped: { code: string; reason: string }[];
}

export function toFormulationIngredients(records: FeedIngredientRecord[], ctx: AdapterContext): AdaptResult {
  const ingredients: FormulationIngredient[] = [];
  const skipped: AdaptResult['skipped'] = [];

  for (const r of records) {
    const code = r.ingredientCode;
    const restr = r.speciesRestrictions ?? [];
    if (restr.length > 0 && restr.includes('COW')) {
      skipped.push({ code, reason: 'SPECIES_RESTRICTED' });
      continue;
    }
    const dm = toNum(r.dmPercent);
    if (dm === undefined || dm <= 0 || dm > 100) {
      skipped.push({ code, reason: 'BAD_DRY_MATTER' });
      continue;
    }
    const composition: Partial<Record<NutrientKey, number>> = {};
    const put = (k: NutrientKey, v: Num): void => {
      const n = toNum(v);
      if (n !== undefined) composition[k] = n;
    };
    put('cp', r.cpPercent);
    put('tdn', r.tdnPercent);
    put('me', r.meValueMjPerKg);
    put('ndf', r.ndfPercent);
    put('ca', r.caPercent);
    put('p', r.pPercent);

    const price = ctx.priceOverrides?.[code] ?? toNum(r.avgPriceBdtPerKg);

    // most restrictive max-inclusion entry that matches COW + this purpose
    let maxPercentDm: number | undefined;
    // Older admin writes stored this column as a JSON *string*; accept both so a cap is never silently dropped.
    let maxIncl: unknown = r.maxInclusionJson;
    if (typeof maxIncl === 'string') {
      try {
        maxIncl = JSON.parse(maxIncl);
      } catch {
        maxIncl = undefined;
      }
    }
    if (Array.isArray(maxIncl)) {
      const cow = (maxIncl as { species?: string; productionStage?: string; maxPercentDm?: number }[]).filter(
        (e) => e?.species === 'COW' && !!e.productionStage && typeof e.maxPercentDm === 'number',
      );
      for (const e of cow) {
        if (e.productionStage === 'ALL' || STAGES[ctx.purpose].includes(e.productionStage as string)) {
          maxPercentDm = maxPercentDm === undefined ? e.maxPercentDm : Math.min(maxPercentDm, e.maxPercentDm as number);
        }
      }
      // Safety: a cap that exists only for other stages must not leave this purpose unlimited —
      // fall back to the most conservative COW cap for the ingredient.
      if (maxPercentDm === undefined && cow.length > 0) {
        maxPercentDm = Math.min(...cow.map((e) => e.maxPercentDm as number));
      }
    }

    const klass = r.klass ?? SEED_CLASS_MAP[code] ?? guessClass(dm, composition.cp, composition.ndf);
    // A mineral supplement carries no protein, energy or fibre; leaving them unknown would drop it from every ration
    // that has an upper fibre limit.
    if (klass === 'MINERAL') for (const k of ['cp', 'tdn', 'me', 'ndf'] as const) composition[k] ??= 0;

    ingredients.push({
      code,
      nameBn: r.nameBn ?? r.localNamesBn?.[0] ?? code,
      ...(r.nameEn ?? r.localNamesEn?.[0] ? { nameEn: (r.nameEn ?? r.localNamesEn?.[0])! } : {}),
      klass,
      dmPercent: dm,
      priceTkPerKgAsFed: price ?? Number.NaN, // NaN → core drops it with PRICE_MISSING (never invent a price)
      composition,
      ...(maxPercentDm !== undefined ? { maxPercentDm } : {}),
      ...(ctx.farmSupply?.[code] !== undefined
        ? { farm: ctx.farmSupply[code]! }
        : ctx.availableAsFedKg?.[code] !== undefined
          ? { availableAsFedKg: ctx.availableAsFedKg[code]! }
          : {}),
      ...(ctx.preferredCodes?.includes(code) ? { preferred: true } : ctx.limitedCodes?.includes(code) ? { limited: true } : {}),
    });
  }
  return { ingredients, skipped };
}
