/**
 * "প্রাণী ডাক্তার" own feed-additive products and the rules that decide which animal gets which (pure, no DB).
 *
 *   • ফ্যাটেনিং গুরু (PD_FATTENING_GURU)   – powder premix for FATTENING cattle; fixed daily dose by body weight.
 *                                           Also used for GROWING (male) animals, from the lowest weight band upwards.
 *   • দুধ মাস্টার (PD_DUDH_MASTER)        – powder premix for lactating cows; fixed daily dose by milk yield.
 *                                           Also used (smallest dose) for DRY_PREGNANT / DRY_OPEN / HEIFER — it carries no
 *                                           limestone, so it does not raise calcium.
 *   • ক্যালসিয়াম মাস্টার (PD_CALCIUM_MASTER) – DCP-based Ca/P powder, for every cow / heifer / growing animal and, as a gap-fill, calves too. Its quantity is NOT
 *                                           fixed: the optimiser adds what the ration's Ca/P shortfall needs.
 *
 * All composition / dose numbers below are the owner's standard (PD Nutrition Booster sheets, 2026-11-29). Items marked
 * DRAFT are still to be confirmed by the vet / the supplier's certificate of analysis.
 */
import type { FeedIngredientRecord } from './adapter.js';
import type { AnimalProfile, FeedingPurpose } from './requirement.js';
import type { FormulationIngredient, IngredientClass } from './types.js';

export type PdProductCode = 'PD_FATTENING_GURU' | 'PD_DUDH_MASTER' | 'PD_CALCIUM_MASTER';

export const PD_PRODUCT_CODES: readonly PdProductCode[] = ['PD_FATTENING_GURU', 'PD_DUDH_MASTER', 'PD_CALCIUM_MASTER'];

export function isPdProductCode(code: string): code is PdProductCode {
  return (PD_PRODUCT_CODES as readonly string[]).includes(code);
}

export interface PdProduct {
  code: PdProductCode;
  nameBn: string;
  nameEn: string;
  /** FIXED_DOSE: exact grams/day by body weight or milk. GAP_FILL: the optimiser decides how much (Ca/P shortfall). */
  kind: 'FIXED_DOSE' | 'GAP_FILL';
  klass: IngredientClass;
  /** Dry matter, % of as-fed (powder). DRAFT — confirm from the batch certificate. */
  dmPercent: number;
  /** Ca / P content, % of the AS-FED product. */
  caPercentAsFed: number;
  pPercentAsFed: number;
  /** Selling price per kg (BDT). Used only when the admin main-price table has no approved row for the code. DRAFT. */
  defaultPriceTkPerKg: number;
  packSizesKg: readonly number[];
  /** true = switched off by an admin: the engine does not add it to any ration. */
  disabled?: boolean;
  /** true = a vet has signed off the product's doses (clears the "needs vet review" flag on the dry-cow dose). */
  vetApproved?: boolean;
}

const PACKS = [1, 3, 5, 10, 20] as const;

export const PD_PRODUCTS: Record<PdProductCode, PdProduct> = {
  PD_FATTENING_GURU: {
    code: 'PD_FATTENING_GURU',
    nameBn: 'প্রাণী ডাক্তার ফ্যাটেনিং গুরু',
    nameEn: 'Prani Doctor Fattening Guru',
    kind: 'FIXED_DOSE',
    klass: 'ADDITIVE',
    dmPercent: 95,
    // 266.7 g limestone per kg × ~38% Ca = ~10.1% Ca. The product has no phosphorus source (the carrier's trace P is ignored).
    caPercentAsFed: 10.1,
    pPercentAsFed: 0,
    defaultPriceTkPerKg: 300,
    packSizesKg: PACKS,
  },
  PD_DUDH_MASTER: {
    code: 'PD_DUDH_MASTER',
    nameBn: 'প্রাণী ডাক্তার দুধ মাস্টার',
    nameEn: 'Prani Doctor Dudh Master',
    kind: 'FIXED_DOSE',
    klass: 'ADDITIVE',
    dmPercent: 95,
    // No limestone by design (dry / transition cows). The rice-polish carrier's trace Ca/P is ignored (conservative).
    caPercentAsFed: 0,
    pPercentAsFed: 0,
    defaultPriceTkPerKg: 400,
    packSizesKg: PACKS,
  },
  PD_CALCIUM_MASTER: {
    code: 'PD_CALCIUM_MASTER',
    nameBn: 'প্রাণী ডাক্তার ক্যালসিয়াম মাস্টার',
    nameEn: 'Prani Doctor Calcium Master',
    kind: 'GAP_FILL',
    klass: 'MINERAL',
    dmPercent: 95,
    // Feed-grade DCP: Ca ~22%, P ~18% (DRAFT — replace with the supplier's COA values).
    caPercentAsFed: 22,
    pPercentAsFed: 18,
    defaultPriceTkPerKg: 160,
    packSizesKg: PACKS,
  },
};

export interface PdDoseBand {
  /** Human label of the band, e.g. "৭–১২ লিটার". */
  labelBn: string;
  gramsPerDay: number;
}

/** Fattening: grams/day by body weight (kg). Below the first band no booster is set. */
export const FATTENING_GURU_BANDS: readonly { minKg: number; labelBn: string; gramsPerDay: number }[] = [
  { minKg: 150, labelBn: '১৫০–২৫০ কেজি', gramsPerDay: 125 },
  { minKg: 250, labelBn: '২৫০–৩৫০ কেজি', gramsPerDay: 150 },
  { minKg: 350, labelBn: '৩৫০–৪৫০ কেজি', gramsPerDay: 200 },
  { minKg: 450, labelBn: '৪৫০ কেজির বেশি', gramsPerDay: 225 },
];

/** Dairy: grams/day by milk (litres/day). */
export const DUDH_MASTER_BANDS: readonly { maxLitres: number; labelBn: string; gramsPerDay: number }[] = [
  { maxLitres: 6, labelBn: 'দৈনিক ৬ লিটার পর্যন্ত', gramsPerDay: 100 },
  { maxLitres: 12, labelBn: '৭–১২ লিটার', gramsPerDay: 125 },
  { maxLitres: 18, labelBn: '১৩–১৮ লিটার', gramsPerDay: 175 },
  { maxLitres: Infinity, labelBn: '১৮ লিটারের বেশি', gramsPerDay: 200 },
];

/** DRAFT (vet to confirm): dose for dry / pregnant cows and heifers — the smallest dairy band. */
export const DUDH_MASTER_NON_LACTATING_GRAMS = 100;

export interface PdFatteningBand { minKg: number; labelBn: string; gramsPerDay: number }
export interface PdDairyBand { maxLitres: number; labelBn: string; gramsPerDay: number }

/**
 * Everything the engine needs to know about the PD products at run time: the products themselves and the dose tables.
 * Built-in defaults below; `resolvePdCatalog` (pd-product-config.ts) overlays the admin's saved changes.
 */
export interface PdCatalog {
  products: Record<PdProductCode, PdProduct>;
  fatteningBands: readonly PdFatteningBand[];
  dairyBands: readonly PdDairyBand[];
  nonLactatingGrams: number;
}

export const DEFAULT_PD_CATALOG: PdCatalog = {
  products: PD_PRODUCTS,
  fatteningBands: FATTENING_GURU_BANDS,
  dairyBands: DUDH_MASTER_BANDS,
  nonLactatingGrams: DUDH_MASTER_NON_LACTATING_GRAMS,
};

/** Litres of milk per kg of milk (density ~1.03). */
const MILK_KG_PER_LITRE = 1.03;

/** 123 → ১২৩ (Bangla digits, for messages shown to farmers). */
export const bnDigits = (n: number | string): string => String(n).replace(/\d/g, (c) => '০১২৩৪৫৬৭৮৯'.charAt(Number(c)));

export interface PdFixedDose {
  product: PdProduct;
  gramsPerDay: number;
  bandBn: string;
  /** true = dose is a proposal that still needs the vet's confirmation. */
  needsVetReview: boolean;
}

export interface PdPlanWarning {
  code: 'PD_HI_TIER_NEEDED' | 'PD_BELOW_WEIGHT_RANGE' | 'PD_WEIGHT_MISSING' | 'PD_NON_LACTATING_DOSE_DRAFT';
  messageBn: string;
}

export interface PdPlan {
  purpose: FeedingPurpose;
  /** Products added at an exact daily dose. */
  fixed: PdFixedDose[];
  /** Products the optimiser may add, as much as the ration needs. */
  gapFill: PdProduct[];
  warnings: PdPlanWarning[];
}

/** Which PD products an animal gets. Pure; the same animal (and catalogue) always gets the same plan. */
export function planPdProducts(
  animal: Pick<AnimalProfile, 'purpose' | 'bodyWeightKg' | 'milkKgPerDay'>,
  catalog: PdCatalog = DEFAULT_PD_CATALOG,
): PdPlan {
  const plan: PdPlan = { purpose: animal.purpose, fixed: [], gapFill: [], warnings: [] };
  const { products } = catalog;
  const on = (p: PdProduct): boolean => p.disabled !== true;

  switch (animal.purpose) {
    case 'FATTENING':
    case 'GROWING': {
      // Growing bulls / male calves are fed for weight gain: they get ফ্যাটেনিং গুরু (by body weight), never দুধ মাস্টার.
      if (!on(products.PD_FATTENING_GURU)) break;
      const band = [...catalog.fatteningBands].reverse().find((b) => animal.bodyWeightKg >= b.minKg);
      if (!band) {
        const lowest = catalog.fatteningBands[0]?.minKg ?? 150;
        plan.warnings.push({
          code: 'PD_BELOW_WEIGHT_RANGE',
          messageBn: `ওজন ${bnDigits(lowest)} কেজির কম — ফ্যাটেনিং গুরুর ডোজ এই ওজনের জন্য নির্ধারিত নেই, তাই রেশনে যোগ করা হয়নি।`,
        });
        break;
      }
      plan.fixed.push({ product: products.PD_FATTENING_GURU, gramsPerDay: band.gramsPerDay, bandBn: band.labelBn, needsVetReview: false });
      // Our own calcium-phosphorus product fills the gap instead of the generic DCP.
      if (on(products.PD_CALCIUM_MASTER)) plan.gapFill.push(products.PD_CALCIUM_MASTER);
      break;
    }
    case 'DAIRY': {
      const litres = Math.max(0, animal.milkKgPerDay ?? 0) / MILK_KG_PER_LITRE;
      if (on(products.PD_DUDH_MASTER)) {
        const band = catalog.dairyBands.find((b) => litres <= b.maxLitres) ?? catalog.dairyBands[catalog.dairyBands.length - 1]!;
        plan.fixed.push({ product: products.PD_DUDH_MASTER, gramsPerDay: band.gramsPerDay, bandBn: band.labelBn, needsVetReview: false });
        const hiFrom = Math.max(...catalog.dairyBands.map((b) => b.maxLitres).filter(Number.isFinite));
        if (Number.isFinite(hiFrom) && litres > hiFrom) {
          plan.warnings.push({
            code: 'PD_HI_TIER_NEEDED',
            messageBn: `দৈনিক ${bnDigits(hiFrom)} লিটারের বেশি দুধ — এই গাভীর ভিটামিন-মিনারেল ঘাটতি বেশি; দুধ মাস্টারের উচ্চ-ঘনত্বের (Hi) ভ্যারিয়েন্ট বিবেচনা করুন। স্ট্যান্ডার্ডে ${bnDigits(band.gramsPerDay)} গ্রামের বেশি দেবেন না।`,
          });
        }
      }
      if (on(products.PD_CALCIUM_MASTER)) plan.gapFill.push(products.PD_CALCIUM_MASTER);
      break;
    }
    case 'DRY_PREGNANT':
    case 'DRY_OPEN':
    case 'HEIFER': {
      // Calcium / phosphorus that grass, straw and grain cannot give: our own calcium product fills ONLY the shortfall up to the
      // animal's requirement (never more), the same as the generic DCP would (DRAFT — vet to confirm for late-pregnant dry cows).
      if (on(products.PD_CALCIUM_MASTER)) plan.gapFill.push(products.PD_CALCIUM_MASTER);
      if (!on(products.PD_DUDH_MASTER)) break;
      const reviewed = products.PD_DUDH_MASTER.vetApproved === true;
      plan.fixed.push({
        product: products.PD_DUDH_MASTER,
        gramsPerDay: catalog.nonLactatingGrams,
        bandBn: 'দুধ নেই / গর্ভবতী / বকনা / বাড়ন্ত',
        needsVetReview: !reviewed,
      });
      if (!reviewed) {
        plan.warnings.push({
          code: 'PD_NON_LACTATING_DOSE_DRAFT',
          messageBn: `দুধ ছাড়া গাভী ও বকনার জন্য দুধ মাস্টারের ছোট মাত্রা (${bnDigits(catalog.nonLactatingGrams)} গ্রাম) প্রস্তাবিত; পশুচিকিৎসকের নিশ্চিতকরণ বাকি। ক্যালসিয়াম মাস্টার শুধু ঘাটতি পূরণে যোগ হয়।`,
        });
      }
      break;
    }
    default:
      // CALF: no fixed-dose product, but the calcium master may fill a Ca/P gap (it replaces the generic DCP). Relaxed on the owner's request.
      if (on(products.PD_CALCIUM_MASTER)) plan.gapFill.push(products.PD_CALCIUM_MASTER);
      break;
  }
  return plan;
}

/** The ration-engine ingredient for a FIXED_DOSE product: exactly `gramsPerDay` of the product, every day. */
export function pdFixedIngredient(dose: PdFixedDose, dmIntakeKg: number, priceTkPerKg: number): FormulationIngredient {
  const p = dose.product;
  const asFedKg = dose.gramsPerDay / 1000;
  const percentDm = ((asFedKg * p.dmPercent) / 100 / dmIntakeKg) * 100;
  const dmBasis = (asFed: number): number => asFed / (p.dmPercent / 100);
  return {
    code: p.code,
    nameBn: p.nameBn,
    nameEn: p.nameEn,
    klass: p.klass,
    dmPercent: p.dmPercent,
    priceTkPerKgAsFed: priceTkPerKg,
    // The premix carries no protein / energy / fibre; zeros (not "unknown") so it is never dropped by a fibre limit.
    composition: { cp: 0, tdn: 0, me: 0, ndf: 0, ca: dmBasis(p.caPercentAsFed), p: dmBasis(p.pPercentAsFed) },
    minPercentDm: percentDm,
    maxPercentDm: percentDm,
  };
}

/** The catalogue-style record for a GAP_FILL product, so the engine's normal mineral pipeline (price, caps) handles it. */
export function pdGapFillRecord(p: PdProduct): FeedIngredientRecord {
  return {
    ingredientCode: p.code,
    nameBn: p.nameBn,
    nameEn: p.nameEn,
    dmPercent: p.dmPercent,
    cpPercent: 0,
    caPercent: p.caPercentAsFed / (p.dmPercent / 100),
    pPercent: p.pPercentAsFed / (p.dmPercent / 100),
    klass: p.klass,
  };
}

export interface PdFixedLineSummary {
  code: PdProductCode;
  nameBn: string;
  gramsPerDay: number;
  bandBn: string;
  kgPerMonth: number;
  priceTkPerKg: number;
  /** BDT per animal per day / per 30 days. */
  costTkPerDay: number;
  costTkPerMonth: number;
  /** true = price comes from the code's default, not an approved admin price. */
  priceEstimated: boolean;
  needsVetReview: boolean;
  /** Minerals this dose supplies per animal per day, in grams (as-fed Ca/P % x dose). */
  caGramsPerDay: number;
  pGramsPerDay: number;
}

export function summarizeFixedDose(dose: PdFixedDose, priceTkPerKg: number, priceEstimated: boolean): PdFixedLineSummary {
  const kgPerDay = dose.gramsPerDay / 1000;
  const r2 = (n: number): number => Math.round(n * 100) / 100;
  return {
    code: dose.product.code,
    nameBn: dose.product.nameBn,
    gramsPerDay: dose.gramsPerDay,
    bandBn: dose.bandBn,
    kgPerMonth: r2(kgPerDay * 30),
    priceTkPerKg,
    costTkPerDay: r2(kgPerDay * priceTkPerKg),
    costTkPerMonth: r2(kgPerDay * 30 * priceTkPerKg),
    priceEstimated,
    needsVetReview: dose.needsVetReview,
    caGramsPerDay: r2((dose.gramsPerDay * dose.product.caPercentAsFed) / 100),
    pGramsPerDay: r2((dose.gramsPerDay * dose.product.pPercentAsFed) / 100),
  };
}
