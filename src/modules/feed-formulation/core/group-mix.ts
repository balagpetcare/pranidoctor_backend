/**
 * Section (group) feed formula. A farm section (e.g. "fattening", "heifer") holds many animals. Instead of weighing a
 * different concentrate for each animal, the farmer mixes ONE concentrate for the whole section; each animal then gets
 * its own number of kilograms of that mix, plus its own grass / straw.
 *
 * Pure functions. They only re-arrange rations the optimiser already solved for each animal - no new nutrient numbers
 * are invented here.
 *
 *   mix share of feed F  = (kg of F over all animals) / (kg of all concentrate over all animals)
 *   animal's concentrate = the animal's own solved concentrate kg per day (the mix replaces its separate feeds)
 *
 * DRAFT: the deviation limit below is a practice-based default for the veterinarian to review.
 */
import { ROUGHAGE_CLASSES } from './types.js';
import type { FormulationResult, IngredientClass } from './types.js';

export const GROUP_MIX_DRAFT = {
  /** An animal whose own concentrate differs from the section mix by more than this (% points of the mix) is flagged. */
  deviationWarnPercent: 20,
  /** Shares are rounded to this step (% of the mix) so the weighing chart is easy to follow. */
  shareStepPercent: 0.1,
} as const;

export interface GroupAnimalInput {
  animalId: string;
  /** Tag or name shown to the farmer. */
  label: string;
  /** The animal's solved ration (the tier the farmer chose for the section). */
  result: FormulationResult;
}

export interface GroupMixLine {
  code: string;
  nameBn: string;
  klass: IngredientClass;
  /** % of the concentrate mix, as fed. Sums to 100. */
  sharePercent: number;
  /** kg per day over the whole section. */
  kgPerDay: number;
}

export interface GroupRoughageLine {
  code: string;
  nameBn: string;
  klass: IngredientClass;
  asFedKg: number;
}

export interface GroupAnimalPlan {
  animalId: string;
  label: string;
  /** Grass / straw / silage for this animal, per day (its own amounts - not mixed). */
  roughage: GroupRoughageLine[];
  /** kg of the section mix this animal gets per day. */
  mixKgPerDay: number;
  /** How far this animal's own concentrate is from the section mix, in % points (0 = identical). */
  deviationPercent: number;
}

export interface GroupFormula {
  headCount: number;
  mix: GroupMixLine[];
  /** kg of the section mix needed per day for all animals. */
  mixKgPerDay: number;
  animals: GroupAnimalPlan[];
  /** Section totals of grass / straw / silage per day. */
  roughageTotals: GroupRoughageLine[];
  warningsBn: string[];
}

const isRoughage = (k: IngredientClass): boolean => (ROUGHAGE_CLASSES as readonly string[]).includes(k);
const round = (n: number, d: number): number => Math.round(n * 10 ** d) / 10 ** d;

/** Rounds shares to the step and makes them add up to exactly 100 (largest-remainder). */
export function roundShares(raw: number[], step: number = GROUP_MIX_DRAFT.shareStepPercent): number[] {
  if (raw.length === 0) return [];
  const units = 100 / step;
  const scaled = raw.map((s) => (s / 100) * units);
  const floors = scaled.map(Math.floor);
  let left = Math.round(units) - floors.reduce((a, b) => a + b, 0);
  const order = scaled.map((s, i) => ({ i, r: s - Math.floor(s) })).sort((a, b) => b.r - a.r);
  for (const o of order) {
    if (left <= 0) break;
    floors[o.i]! += 1;
    left -= 1;
  }
  return floors.map((f) => round(f * step, 4));
}

export function buildGroupFormula(animals: GroupAnimalInput[]): GroupFormula | null {
  const usable = animals.filter((a) => a.result.lines.length > 0);
  if (usable.length === 0) return null;

  const warningsBn: string[] = [];
  const skipped = animals.length - usable.length;
  if (skipped > 0) warningsBn.push(`${skipped}টি পশুর রেশন তৈরি হয়নি — এগুলো সেকশনের হিসাবে ধরা হয়নি।`);

  const concKg = new Map<string, { nameBn: string; klass: IngredientClass; kg: number }>();
  const roughTotals = new Map<string, GroupRoughageLine>();
  const perAnimalConc: { id: string; byCode: Map<string, number>; total: number }[] = [];

  for (const a of usable) {
    const byCode = new Map<string, number>();
    let total = 0;
    for (const l of a.result.lines) {
      if (l.asFedKg <= 0) continue;
      if (isRoughage(l.klass)) {
        const t = roughTotals.get(l.code);
        if (t) t.asFedKg += l.asFedKg;
        else roughTotals.set(l.code, { code: l.code, nameBn: l.nameBn, klass: l.klass, asFedKg: l.asFedKg });
      } else {
        byCode.set(l.code, (byCode.get(l.code) ?? 0) + l.asFedKg);
        total += l.asFedKg;
        const c = concKg.get(l.code);
        if (c) c.kg += l.asFedKg;
        else concKg.set(l.code, { nameBn: l.nameBn, klass: l.klass, kg: l.asFedKg });
      }
    }
    perAnimalConc.push({ id: a.animalId, byCode, total });
  }

  const totalConc = [...concKg.values()].reduce((s, c) => s + c.kg, 0);
  if (totalConc <= 0) {
    warningsBn.push('এই সেকশনের রেশনে কোনো দানাদার খাবার নেই — মিশ্রণের দরকার নেই।');
  }

  const codes = [...concKg.keys()].sort((a, b) => concKg.get(b)!.kg - concKg.get(a)!.kg);
  const rawShares = codes.map((c) => (totalConc > 0 ? (concKg.get(c)!.kg / totalConc) * 100 : 0));
  const shares = totalConc > 0 ? roundShares(rawShares) : rawShares;
  const mix: GroupMixLine[] = codes.map((code, i) => {
    const c = concKg.get(code)!;
    return { code, nameBn: c.nameBn, klass: c.klass, sharePercent: shares[i]!, kgPerDay: round(c.kg, 3) };
  });

  const shareByCode = new Map(mix.map((m) => [m.code, m.sharePercent]));
  const plans: GroupAnimalPlan[] = usable.map((a, idx) => {
    const own = perAnimalConc[idx]!;
    // Total variation distance between the animal's own mix and the section mix, in % points.
    let dev = 0;
    if (own.total > 0) {
      const all = new Set([...own.byCode.keys(), ...shareByCode.keys()]);
      for (const c of all) dev += Math.abs(((own.byCode.get(c) ?? 0) / own.total) * 100 - (shareByCode.get(c) ?? 0));
      dev /= 2;
    }
    const roughage: GroupRoughageLine[] = a.result.lines
      .filter((l) => isRoughage(l.klass) && l.asFedKg > 0)
      .map((l) => ({ code: l.code, nameBn: l.nameBn, klass: l.klass, asFedKg: round(l.asFedKg, 2) }));
    return { animalId: a.animalId, label: a.label, roughage, mixKgPerDay: round(own.total, 2), deviationPercent: round(dev, 1) };
  });

  const far = plans.filter((p) => p.deviationPercent > GROUP_MIX_DRAFT.deviationWarnPercent);
  if (far.length > 0) {
    warningsBn.push(
      `${far.length}টি পশুর নিজস্ব দানাদার হিসাব সেকশনের মিশ্রণ থেকে বেশ আলাদা (${far.map((p) => p.label).slice(0, 5).join(', ')})। এদের আলাদা সেকশনে রাখলে খাবার আরও সঠিক হবে।`,
    );
  }

  const roughageTotals = [...roughTotals.values()]
    .map((r) => ({ ...r, asFedKg: round(r.asFedKg, 2) }))
    .sort((a, b) => b.asFedKg - a.asFedKg);

  return {
    headCount: usable.length,
    mix,
    mixKgPerDay: round(totalConc, 2),
    animals: plans,
    roughageTotals,
    warningsBn,
  };
}

export interface BatchChartLine {
  code: string;
  nameBn: string;
  klass: IngredientClass;
  sharePercent: number;
  kg: number;
}

export interface BatchChart {
  /** Total kg of mix to prepare. */
  totalKg: number;
  /** How many days of the section's feeding this covers. */
  days: number;
  lines: BatchChartLine[];
  /** kg of the mix per animal per day, in order of `formula.animals`. */
  perAnimalKgPerDay: { animalId: string; label: string; kgPerDay: number; kgForBatch: number }[];
}

/** Weighing chart for the section mix: give EITHER the kg to prepare OR the number of days to cover. */
export function buildBatchChart(formula: GroupFormula, want: { totalKg: number } | { days: number }): BatchChart | null {
  if (formula.mixKgPerDay <= 0) return null;
  let totalKg: number;
  let days: number;
  if ('totalKg' in want) {
    if (!(want.totalKg > 0)) return null;
    totalKg = want.totalKg;
    days = totalKg / formula.mixKgPerDay;
  } else {
    if (!(want.days > 0)) return null;
    days = want.days;
    totalKg = formula.mixKgPerDay * days;
  }
  const lines = formula.mix.map((m) => ({
    code: m.code,
    nameBn: m.nameBn,
    klass: m.klass,
    sharePercent: m.sharePercent,
    kg: round((m.sharePercent / 100) * totalKg, 2),
  }));
  return {
    totalKg: round(totalKg, 2),
    days: round(days, 1),
    lines,
    perAnimalKgPerDay: formula.animals.map((a) => ({
      animalId: a.animalId,
      label: a.label,
      kgPerDay: a.mixKgPerDay,
      kgForBatch: round(a.mixKgPerDay * days, 2),
    })),
  };
}
