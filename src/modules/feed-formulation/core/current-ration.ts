import { ROUGHAGE_CLASSES, type FormulationIngredient, type NutrientKey, type RationLine, type RationRequirement } from './types.js';

export interface CurrentFeedAmount { code: string; asFedKgPerDay: number }

/** Evaluate the amounts actually supplied; never scale them to the target intake. */
export function analyzeCurrentRation(
  amounts: readonly CurrentFeedAmount[],
  ingredients: readonly FormulationIngredient[],
  requirement: RationRequirement,
) {
  const byCode = new Map(ingredients.map((i) => [i.code, i]));
  const seen = new Set<string>();
  const rows = amounts.map(({ code, asFedKgPerDay }) => {
    if (seen.has(code) || !Number.isFinite(asFedKgPerDay) || asFedKgPerDay <= 0) throw new Error('INVALID_AMOUNT');
    seen.add(code);
    const ingredient = byCode.get(code);
    if (!ingredient || !(ingredient.dmPercent > 0 && ingredient.dmPercent <= 100)) throw new Error('UNKNOWN_FEED');
    return { ingredient, asFedKgPerDay, dmKg: asFedKgPerDay * ingredient.dmPercent / 100 };
  });
  const dmKg = rows.reduce((sum, r) => sum + r.dmKg, 0);
  if (!(dmKg > 0)) throw new Error('EMPTY_RATION');
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const nutrients = (['cp', 'tdn', 'me', 'ndf', 'ca', 'p'] as NutrientKey[]).map((key) => {
    const known = rows.every((r) => Number.isFinite(r.ingredient.composition[key]));
    const achieved = known ? rows.reduce((sum, r) => sum + r.dmKg * r.ingredient.composition[key]!, 0) / dmKg : null;
    const min = requirement.minimums[key] ?? null;
    const max = requirement.maximums[key] ?? null;
    const status = achieved === null ? 'UNKNOWN' : min !== null && achieved < min - 1e-6 ? 'BELOW_MIN' : max !== null && achieved > max + 1e-6 ? 'ABOVE_MAX' : 'WITHIN_RANGE';
    return { nutrient: key, achieved: achieved === null ? null : round(achieved), min, max, status };
  });
  const roughage = rows.filter((r) => ROUGHAGE_CLASSES.includes(r.ingredient.klass)).reduce((sum, r) => sum + r.dmKg, 0) / dmKg * 100;
  const lines = rows.map((r) => {
    const percentDm = r.dmKg / dmKg * 100;
    const max = r.ingredient.maxPercentDm;
    return { code: r.ingredient.code, nameBn: r.ingredient.nameBn, asFedKgPerDay: r.asFedKgPerDay, dmKg: round(r.dmKg), percentDm: round(percentDm), maxPercentDm: max ?? null, exceedsLimit: max !== undefined && percentDm > max + 1e-6 };
  });
  const minR = requirement.roughageMinPercentDm;
  const maxC = requirement.concentrateMaxPercentDm;
  return {
    lines, nutrients, dmKgPerDay: round(dmKg), targetDmKgPerDay: requirement.dmIntakeKg,
    dmDifferenceKg: round(dmKg - requirement.dmIntakeKg), roughagePercentDm: round(roughage),
    roughageBelowMin: minR !== undefined && roughage < minR - 1e-6,
    concentrateAboveMax: maxC !== undefined && 100 - roughage > maxC + 1e-6,
    marketCostTkPerDay: rows.every((r) => Number.isFinite(r.ingredient.priceTkPerKgAsFed) && r.ingredient.priceTkPerKgAsFed > 0)
      ? round(rows.reduce((sum, r) => sum + r.asFedKgPerDay * r.ingredient.priceTkPerKgAsFed, 0)) : null,
  };
}

/** Daily as-fed changes needed to move from the recorded ration to a proposed one. */
export function compareRationAmounts(current: readonly CurrentFeedAmount[], proposed: readonly Pick<RationLine, 'code' | 'asFedKg'>[]) {
  const before = new Map(current.map((a) => [a.code, a.asFedKgPerDay]));
  const after = new Map(proposed.map((a) => [a.code, a.asFedKg]));
  return [...new Set([...before.keys(), ...after.keys()])].map((code) => {
    const fromKgPerDay = before.get(code) ?? 0;
    const toKgPerDay = after.get(code) ?? 0;
    return { code, fromKgPerDay, toKgPerDay, changeKgPerDay: Math.round((toKgPerDay - fromKgPerDay) * 1000) / 1000 };
  }).filter((r) => r.changeKgPerDay !== 0);
}
