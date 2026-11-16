/**
 * Least-cost ration formulation for ONE animal, per day, on a dry-matter basis.
 *
 *  - variables are fractions of the ration dry matter (sum = 1)
 *  - prices are per kg AS-FED, converted to cost per kg DM (price / DM fraction)
 *  - max / min inclusion (% DM), farmer stock limits and budget are real LP constraints
 *  - never invents a price (ingredients without a valid price are dropped, with a warning)
 *  - when targets cannot all be met it returns the closest ration + explicit shortfalls
 *    (never an "equal parts" mixture)
 *
 * Pure: no database, no framework, no randomness.
 */
import { solveLp, type LpModel, type LpRow } from './simplex.js';
import {
  EXCLUDED_CLASSES_DEFAULT,
  ROUGHAGE_CLASSES,
  type FormulationIngredient,
  type FormulationOptions,
  type FormulationResult,
  type FormulationWarning,
  type NutrientKey,
  type NutrientReport,
  type RationLine,
  type RationRequirement,
  type RationSource,
  type Shortfall,
} from './types.js';

const ALL_NUTRIENTS: NutrientKey[] = ['cp', 'tdn', 'me', 'ndf', 'ca', 'p'];
const DEFAULT_HARD: NutrientKey[] = ['cp', 'tdn', 'me', 'ndf'];
const TOL = 1e-6;

interface Candidate {
  ing: FormulationIngredient;
  source: RationSource;
  /** cash cost of 1 kg DM, BDT (0 for own stock) — drives the budget constraint */
  costPerDmKg: number;
  /** objective weight per kg DM (cash + a tiny own-stock value, minus preference discount) */
  objPerDmKg: number;
  /** cash price per kg as-fed (0 for own stock) */
  cashPriceAsFed: number;
  /** market price per kg as-fed, when known */
  marketPriceAsFed: number;
  lb: number;
  ub: number;
  /** true when the same ingredient also appears as another candidate (OWN + PURCHASED) */
  split: boolean;
  isRoughage: boolean;
}

const OWN_TIE_BREAK = 1e-3; // own stock is nearly free but not exactly, so the LP stays deterministic
const PREFERRED_DISCOUNT = 0.9;

function round(v: number, d: number): number {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

function selectCandidates(
  ingredients: FormulationIngredient[],
  req: RationRequirement,
  hard: NutrientKey[],
  excluded: readonly string[],
  warnings: FormulationWarning[],
): Candidate[] {
  const out: Candidate[] = [];
  const dropped: Record<string, string[]> = {};
  const drop = (code: string, why: string): void => {
    (dropped[why] ??= []).push(code);
  };
  const missingMin: string[] = [];

  for (const ing of ingredients) {
    if (excluded.includes(ing.klass)) {
      drop(ing.code, 'EXCLUDED_CLASS');
      continue;
    }
    if (!(ing.dmPercent > 0 && ing.dmPercent <= 100)) {
      drop(ing.code, 'BAD_DRY_MATTER');
      continue;
    }
    // Farm-supply ingredients may be own-stock only (no price needed); that case is handled below.
    if (!ing.farm && !(Number.isFinite(ing.priceTkPerKgAsFed) && ing.priceTkPerKgAsFed > 0)) {
      drop(ing.code, 'PRICE_MISSING');
      continue;
    }
    // A nutrient with an upper limit must be known, otherwise the limit could be silently broken.
    const unknownMax = hard.some((k) => req.maximums[k] != null && ing.composition[k] == null);
    if (unknownMax) {
      drop(ing.code, 'UNKNOWN_NUTRIENT_FOR_MAX_LIMIT');
      continue;
    }
    if (hard.some((k) => req.minimums[k] != null && ing.composition[k] == null)) missingMin.push(ing.code);

    const dmFrac = ing.dmPercent / 100;
    const priceOk = Number.isFinite(ing.priceTkPerKgAsFed) && ing.priceTkPerKgAsFed > 0;
    const toFrac = (kgAsFed: number): number => (kgAsFed * dmFrac) / req.dmIntakeKg;
    const maxFrac = ing.maxPercentDm != null ? ing.maxPercentDm / 100 : 1;
    const minFrac = ing.minPercentDm != null ? ing.minPercentDm / 100 : 0;

    interface Variant {
      source: RationSource;
      cap: number;
      cash: number;
      market: number;
    }
    const variants: Variant[] = [];
    const farm = ing.farm;
    if (!farm) {
      if (!priceOk) {
        drop(ing.code, 'PRICE_MISSING');
        continue;
      }
      variants.push({
        source: 'PURCHASED',
        cap: ing.availableAsFedKg != null ? toFrac(ing.availableAsFedKg) : Infinity,
        cash: ing.priceTkPerKgAsFed,
        market: ing.priceTkPerKgAsFed,
      });
    } else {
      const own = farm.ownStockKgPerDay ?? 0;
      if (own > 0) {
        variants.push({
          source: 'OWN',
          cap: toFrac(own),
          cash: 0,
          market: farm.ownValueTkPerKgAsFed ?? (priceOk ? ing.priceTkPerKgAsFed : 0),
        });
      }
      const buyable = farm.canPurchase !== false && (farm.purchaseMaxKgPerDay == null || farm.purchaseMaxKgPerDay > 0);
      if (buyable) {
        if (priceOk) {
          variants.push({
            source: 'PURCHASED',
            cap: farm.purchaseMaxKgPerDay != null ? toFrac(farm.purchaseMaxKgPerDay) : Infinity,
            cash: ing.priceTkPerKgAsFed,
            market: ing.priceTkPerKgAsFed,
          });
        } else if (own > 0) {
          warnings.push({
            code: 'PURCHASE_PRICE_MISSING',
            message: `${ing.code}: কেনার দাম নেই — শুধু নিজের মজুত ব্যবহার হবে`,
            ingredients: [ing.code],
          });
        } else {
          drop(ing.code, 'PRICE_MISSING');
          continue;
        }
      }
      if (variants.length === 0) {
        drop(ing.code, 'NOT_AVAILABLE');
        continue;
      }
    }

    const split = variants.length > 1;
    for (const v of variants) {
      let ub = Math.min(1, maxFrac, v.cap);
      let lb = split ? 0 : minFrac;
      if (lb > ub) {
        warnings.push({
          code: 'INCLUSION_BOUNDS_CONFLICT',
          message: `${ing.code}: ন্যূনতম পরিমাণ সর্বোচ্চ সীমা/মজুতের চেয়ে বেশি; সীমা অনুযায়ী ধরা হয়েছে`,
          ingredients: [ing.code],
        });
        lb = ub;
      }
      if (ub < 0) ub = 0;
      const cashPerDm = v.cash / dmFrac;
      const baseObj = v.source === 'OWN' ? (Math.max(v.market * OWN_TIE_BREAK, 0) + 1e-6) / dmFrac : cashPerDm;
      out.push({
        ing,
        source: v.source,
        costPerDmKg: cashPerDm,
        objPerDmKg: ing.preferred ? baseObj * PREFERRED_DISCOUNT : baseObj,
        cashPriceAsFed: v.cash,
        marketPriceAsFed: v.market,
        lb,
        ub,
        split,
        isRoughage: ROUGHAGE_CLASSES.includes(ing.klass),
      });
    }
  }

  for (const [why, codes] of Object.entries(dropped)) {
    warnings.push({
      code: why,
      message:
        why === 'PRICE_MISSING'
          ? 'দাম ছাড়া উপাদান বাদ দেওয়া হয়েছে — দাম দিন'
          : why === 'EXCLUDED_CLASS'
            ? 'মিনারেল/ভিটামিন/অ্যাডিটিভ এই ইঞ্জিনের বাইরে — বাদ'
            : why === 'NOT_AVAILABLE'
              ? 'নিজের মজুত নেই এবং কেনা যাবে না — উপাদান বাদ'
            : why === 'BAD_DRY_MATTER'
              ? 'শুষ্ক পদার্থের তথ্য ভুল — উপাদান বাদ'
              : 'উপাদানের পুষ্টি-তথ্য অনুপস্থিত — বাদ',
      ingredients: codes,
    });
  }
  if (missingMin.length > 0) {
    warnings.push({
      code: 'MISSING_NUTRIENT_DATA',
      message: 'কিছু উপাদানের কিছু পুষ্টি-তথ্য নেই; সেগুলো ০ ধরা হয়েছে (সতর্ক হিসাব)',
      ingredients: missingMin,
    });
  }
  return out;
}

interface Build {
  model: LpModel;
  nFrac: number;
  /** deficit/excess slack columns appended after the fractions */
  slackCount: number;
}

function buildModel(
  cands: Candidate[],
  req: RationRequirement,
  hard: NutrientKey[],
  margin: number,
  budget: number | undefined,
  elastic: boolean,
): Build {
  const n = cands.length;
  const rows: LpRow[] = [];
  const slackRows: Array<{ kind: 'min' | 'max' }> = [];

  const zero = (len: number): number[] => new Array(len).fill(0);

  // First pass: how many slack columns do we need?
  const minTargets = hard
    .map((k) => ({ k, t: (req.minimums[k] ?? 0) * (k === 'ndf' ? 1 : margin) }))
    .filter((x) => req.minimums[x.k] != null && x.t > 0);
  const maxTargets = hard
    .map((k) => ({ k, u: req.maximums[k] as number }))
    .filter((x) => req.maximums[x.k] != null && x.u > 0);
  const slackCount = elastic ? minTargets.length + maxTargets.length : 0;
  const total = n + slackCount;

  const sumRow = zero(total);
  for (let i = 0; i < n; i++) sumRow[i] = 1;
  rows.push({ coeffs: sumRow, rel: 'eq', rhs: 1 });

  let s = 0;
  for (const { k, t } of minTargets) {
    const c = zero(total);
    for (let i = 0; i < n; i++) c[i] = (cands[i]!.ing.composition[k] ?? 0) / t;
    if (elastic) {
      c[n + s] = 1;
      slackRows.push({ kind: 'min' });
      s++;
    }
    rows.push({ coeffs: c, rel: 'ge', rhs: 1 });
  }
  for (const { k, u } of maxTargets) {
    const c = zero(total);
    for (let i = 0; i < n; i++) c[i] = (cands[i]!.ing.composition[k] ?? 0) / u;
    if (elastic) {
      c[n + s] = -1;
      slackRows.push({ kind: 'max' });
      s++;
    }
    rows.push({ coeffs: c, rel: 'le', rhs: 1 });
  }

  if (req.roughageMinPercentDm != null) {
    const c = zero(total);
    cands.forEach((cd, i) => (c[i] = cd.isRoughage ? 1 : 0));
    rows.push({ coeffs: c, rel: 'ge', rhs: req.roughageMinPercentDm / 100 });
  }
  if (req.roughageMaxPercentDm != null) {
    const c = zero(total);
    cands.forEach((cd, i) => (c[i] = cd.isRoughage ? 1 : 0));
    rows.push({ coeffs: c, rel: 'le', rhs: req.roughageMaxPercentDm / 100 });
  }

  // Inclusion limits of an ingredient that is split into OWN + PURCHASED apply to the two together.
  const groups = new Map<string, number[]>();
  cands.forEach((cd, i) => {
    if (cd.split) groups.set(cd.ing.code, [...(groups.get(cd.ing.code) ?? []), i]);
  });
  for (const idx of groups.values()) {
    const ing = cands[idx[0]!]!.ing;
    const members = idx.map((i) => cands[i]!);
    if (ing.maxPercentDm != null) {
      const c = zero(total);
      idx.forEach((i) => (c[i] = 1));
      rows.push({ coeffs: c, rel: 'le', rhs: ing.maxPercentDm / 100 });
    }
    if (ing.minPercentDm != null && ing.minPercentDm > 0) {
      const c = zero(total);
      idx.forEach((i) => (c[i] = 1));
      const reachable = members.reduce((a, m) => a + m.ub, 0);
      rows.push({ coeffs: c, rel: 'ge', rhs: Math.min(ing.minPercentDm / 100, reachable) });
    }
  }

  // Budget is a CASH budget: own stock has cash cost 0.
  const cashPerFraction = cands.map((cd) => cd.costPerDmKg * req.dmIntakeKg);
  const costPerFraction = cands.map((cd) => cd.objPerDmKg * req.dmIntakeKg);
  if (budget != null) {
    const c = zero(total);
    for (let i = 0; i < n; i++) c[i] = cashPerFraction[i]!;
    rows.push({ coeffs: c, rel: 'le', rhs: budget });
  }

  const bigM = 1000 * (Math.max(...costPerFraction, 1) + 1);
  const cost = zero(total);
  for (let i = 0; i < n; i++) cost[i] = costPerFraction[i]!;
  for (let j = 0; j < slackCount; j++) cost[n + j] = bigM;

  const lower = zero(total);
  const upper = new Array(total).fill(Infinity) as number[];
  for (let i = 0; i < n; i++) {
    lower[i] = cands[i]!.lb;
    upper[i] = cands[i]!.ub;
  }

  return { model: { cost, lower, upper, rows }, nFrac: n, slackCount };
}

function achievedOf(cands: Candidate[], f: number[], k: NutrientKey): number {
  let v = 0;
  for (let i = 0; i < cands.length; i++) v += f[i]! * (cands[i]!.ing.composition[k] ?? 0);
  return v;
}

function cashOf(cands: Candidate[], f: number[], dmIntakeKg: number): number {
  let c = 0;
  for (let i = 0; i < cands.length; i++) c += f[i]! * dmIntakeKg * cands[i]!.costPerDmKg;
  return c;
}

function assemble(
  cands: Candidate[],
  f: number[],
  req: RationRequirement,
  hard: NutrientKey[],
  status: FormulationResult['status'],
  warnings: FormulationWarning[],
  minCostTk?: number,
): FormulationResult {
  const lines: RationLine[] = [];
  let dm = 0;
  let asFed = 0;
  let cost = 0;
  let market = 0;
  let roughage = 0;
  cands.forEach((cd, i) => {
    const frac = f[i]!;
    if (frac < 1e-6) return;
    const dmKg = frac * req.dmIntakeKg;
    const asFedKg = dmKg / (cd.ing.dmPercent / 100);
    const costTk = asFedKg * cd.cashPriceAsFed;
    const valueTk = asFedKg * cd.marketPriceAsFed;
    dm += dmKg;
    asFed += asFedKg;
    cost += costTk;
    market += valueTk;
    if (cd.isRoughage) roughage += frac;
    lines.push({
      code: cd.ing.code,
      nameBn: cd.ing.nameBn,
      nameEn: cd.ing.nameEn,
      klass: cd.ing.klass,
      dmKg: round(dmKg, 3),
      asFedKg: round(asFedKg, 3),
      costTk: round(costTk, 2),
      marketValueTk: round(valueTk, 2),
      source: cd.source,
      percentDm: round(frac * 100, 1),
    });
  });
  lines.sort((a, b) => b.dmKg - a.dmKg);
  const purchases = lines
    .filter((l) => l.source === 'PURCHASED')
    .map((l) => ({ code: l.code, nameBn: l.nameBn, asFedKg: l.asFedKg, costTk: l.costTk }));

  const nutrients: NutrientReport[] = [];
  const shortfalls: Shortfall[] = [];
  for (const k of ALL_NUTRIENTS) {
    const min = req.minimums[k];
    const max = req.maximums[k];
    if (min == null && max == null) continue;
    const achieved = achievedOf(cands, f, k);
    const enforced = hard.includes(k);
    const belowMin = min != null && achieved < min - Math.max(TOL, min * 1e-4);
    const aboveMax = max != null && achieved > max + Math.max(TOL, max * 1e-4);
    nutrients.push({
      nutrient: k,
      achieved: round(achieved, 3),
      min,
      max,
      status: belowMin ? 'below_min' : aboveMax ? 'above_max' : enforced ? 'met' : 'info',
      enforced,
    });
    if (enforced && belowMin && min != null)
      shortfalls.push({ nutrient: k, kind: 'below_min', target: min, achieved: round(achieved, 3) });
    if (enforced && aboveMax && max != null)
      shortfalls.push({ nutrient: k, kind: 'above_max', target: max, achieved: round(achieved, 3) });
  }

  return {
    status,
    lines,
    totals: {
      dmKg: round(dm, 3),
      asFedKg: round(asFed, 3),
      costTk: round(cost, 2),
      marketValueTk: round(market, 2),
      costPerKgDmTk: dm > 0 ? round(cost / dm, 2) : 0,
    },
    purchases,
    nutrients,
    shortfalls,
    minCostTk: minCostTk != null ? round(minCostTk, 2) : undefined,
    roughagePercentDm: round(roughage * 100, 1),
    warnings,
  };
}

function emptyResult(status: FormulationResult['status'], warnings: FormulationWarning[]): FormulationResult {
  return {
    status,
    lines: [],
    totals: { dmKg: 0, asFedKg: 0, costTk: 0, marketValueTk: 0, costPerKgDmTk: 0 },
    purchases: [],
    nutrients: [],
    shortfalls: [],
    roughagePercentDm: 0,
    warnings,
  };
}

export function formulateRation(
  ingredients: FormulationIngredient[],
  requirement: RationRequirement,
  options: FormulationOptions = {},
): FormulationResult {
  const warnings: FormulationWarning[] = [];
  const hard = options.hardNutrients ?? DEFAULT_HARD;
  const margin = options.minimumMargin ?? 1;
  const budget = options.budgetTkPerDay;
  const excluded = options.excludedClasses ?? EXCLUDED_CLASSES_DEFAULT;

  if (!(requirement.dmIntakeKg > 0)) {
    warnings.push({ code: 'BAD_DM_INTAKE', message: 'দৈনিক শুষ্ক পদার্থের লক্ষ্য শূন্য বা ভুল' });
    return emptyResult('INFEASIBLE', warnings);
  }

  const cands = selectCandidates(ingredients, requirement, hard, excluded, warnings);
  if (cands.length === 0) return emptyResult('NO_INGREDIENTS', warnings);

  if (
    (requirement.roughageMinPercentDm ?? 0) > 0 &&
    !cands.some((c) => c.isRoughage)
  ) {
    warnings.push({ code: 'NO_ROUGHAGE', message: 'কোনো আঁশজাতীয় খাদ্য (খড়/ঘাস/সাইলেজ) নেই' });
  }

  // 1) cheapest ration meeting every enforced target (ignoring budget)
  const strict = buildModel(cands, requirement, hard, margin, undefined, false);
  const sr = solveLp(strict.model);
  if (sr.status === 'optimal') {
    const minCost = cashOf(cands, sr.x, requirement.dmIntakeKg);
    if (budget == null || minCost <= budget + 1e-6) {
      return assemble(cands, sr.x, requirement, hard, 'OPTIMAL', warnings, minCost);
    }
    // 2) targets reachable, budget is not: best effort inside the budget
    const within = solveLp(buildModel(cands, requirement, hard, margin, budget, true).model);
    if (within.status === 'optimal') {
      return assemble(
        cands,
        within.x.slice(0, cands.length),
        requirement,
        hard,
        'BUDGET_TOO_LOW',
        warnings,
        minCost,
      );
    }
    return assemble(cands, sr.x, requirement, hard, 'BUDGET_TOO_LOW', warnings, minCost);
  }

  // 3) targets cannot all be met: closest ration (smallest relative shortfall, then cheapest)
  const el = solveLp(buildModel(cands, requirement, hard, margin, budget, true).model);
  if (el.status === 'optimal') {
    return assemble(cands, el.x.slice(0, cands.length), requirement, hard, 'RELAXED', warnings);
  }
  const el2 = solveLp(buildModel(cands, requirement, hard, margin, undefined, true).model);
  if (el2.status === 'optimal') {
    return assemble(cands, el2.x.slice(0, cands.length), requirement, hard, 'RELAXED', warnings);
  }
  warnings.push({ code: 'SOLVER_FAILED', message: 'উপাদান ও সীমা মিলিয়ে কোনো রেশন গণনা করা যায়নি' });
  return emptyResult('INFEASIBLE', warnings);
}
