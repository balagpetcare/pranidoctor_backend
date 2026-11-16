/** Builds the three rations shown to the farmer (economy / balanced / high-performance) and a rule-based recommendation. */
import { formulateRation } from './formulate.js';
import type { FormulationIngredient, FormulationResult, RationRequirement } from './types.js';
import type { FeedingPurpose } from './requirement.js';

export type RationTier = 'ECONOMY' | 'BALANCED' | 'HIGH';

/** Safety margin over the computed requirement for each tier (draft, vet-reviewable). */
export const TIER_MARGIN: Record<RationTier, number> = { ECONOMY: 1.0, BALANCED: 1.05, HIGH: 1.12 };

export interface TierRation {
  tier: RationTier;
  margin: number;
  result: FormulationResult;
  withinBudget: boolean;
  /** Same feed mix as the economy ration (so showing it adds nothing). */
  sameAsEconomy: boolean;
  pros: string[];
  cons: string[];
}

export interface RationSet {
  rations: TierRation[];
  recommended: RationTier | null;
  recommendationReasons: string[];
}

const signature = (r: FormulationResult): string =>
  r.lines.map((l) => `${l.code}:${l.percentDm.toFixed(0)}`).join('|');

export function buildRationSet(
  ingredients: FormulationIngredient[],
  requirement: RationRequirement,
  purpose: FeedingPurpose,
  budgetTkPerDay?: number,
): RationSet {
  const rations: TierRation[] = (['ECONOMY', 'BALANCED', 'HIGH'] as RationTier[]).map((tier) => {
    const result = formulateRation(ingredients, requirement, {
      minimumMargin: TIER_MARGIN[tier],
      ...(budgetTkPerDay !== undefined ? { budgetTkPerDay } : {}),
    });
    const withinBudget = budgetTkPerDay === undefined || (result.status === 'OPTIMAL' && result.totals.costTk <= budgetTkPerDay + 1e-6);
    return { tier, margin: TIER_MARGIN[tier], result, withinBudget, sameAsEconomy: false, pros: [], cons: [] };
  });

  const eco = rations[0]!;
  for (const r of rations.slice(1)) r.sameAsEconomy = signature(r.result) === signature(eco.result) && r.result.lines.length > 0;

  // pros / cons from the numbers (never invented)
  const ecoCost = eco.result.totals.costTk;
  for (const r of rations) {
    const cost = r.result.totals.costTk;
    if (r.result.status === 'OPTIMAL') {
      r.pros.push(`সব পুষ্টির চাহিদা পূরণ হয় (নিরাপত্তা মার্জিন ${Math.round((r.margin - 1) * 100)}%)`);
      if (r.tier === 'ECONOMY') r.pros.push('সবচেয়ে কম নগদ খরচ');
      if (r.result.lines.some((l) => l.source === 'OWN')) r.pros.push('নিজের মজুত আগে ব্যবহার হয়েছে');
      else if (cost > ecoCost) r.cons.push(`সাশ্রয়ী রেশনের চেয়ে দৈনিক ${(cost - ecoCost).toFixed(1)} টাকা বেশি`);
      if (r.tier === 'ECONOMY') r.cons.push('চাহিদার সীমায় — খাবারের মান কমলে ঘাটতি হতে পারে');
      if (r.tier === 'HIGH') r.pros.push('উৎপাদন/ওজন বৃদ্ধির বাড়তি নিরাপত্তা');
    } else if (r.result.status === 'BUDGET_TOO_LOW') {
      const min = r.result.minCostTk;
      r.cons.push(
        min !== undefined && budgetTkPerDay !== undefined
          ? `নগদ বাজেটে হচ্ছে না; সব চাহিদা পূরণে ন্যূনতম নগদ খরচ ${min.toFixed(1)} টাকা, বাজেট ${budgetTkPerDay.toFixed(1)} টাকা — ঘাটতি ${(min - budgetTkPerDay).toFixed(1)} টাকা/দিন`
          : `নগদ বাজেটে হচ্ছে না; ন্যূনতম খরচ ${min?.toFixed(1) ?? '?'} টাকা`,
      );
    } else if (r.result.status === 'RELAXED') {
      r.cons.push('সব চাহিদা পূরণ করা যায়নি — ঘাটতির তালিকা দেখুন');
    } else {
      r.cons.push('এই উপাদান দিয়ে রেশন তৈরি করা যায়নি');
    }
    if (budgetTkPerDay !== undefined && r.result.status === 'OPTIMAL') {
      r.pros.push(r.withinBudget ? 'বাজেটের মধ্যে' : 'বাজেটের বাইরে');
    }
  }

  // ---- recommendation
  const reasons: string[] = [];
  const ok = (t: TierRation): boolean => t.result.status === 'OPTIMAL' && t.withinBudget;
  const byTier = (t: RationTier): TierRation => rations.find((r) => r.tier === t)!;
  let rec: RationTier | null = null;

  const preferHigh = purpose === 'DAIRY' || purpose === 'DRY_PREGNANT' || purpose === 'CALF' || purpose === 'HEIFER';
  const order: RationTier[] = preferHigh ? ['BALANCED', 'ECONOMY'] : ['BALANCED', 'ECONOMY'];
  for (const t of order) {
    if (ok(byTier(t))) { rec = t; break; }
  }
  if (rec === 'BALANCED') {
    reasons.push('সব চাহিদা পূরণ করে নিরাপত্তা মার্জিনসহ এবং বাজেটের মধ্যে — সাধারণভাবে সবচেয়ে নিরাপদ পছন্দ');
    if (purpose === 'DRY_PREGNANT') reasons.push('গর্ভবতী গরুর জন্য ঘাটতির ঝুঁকি এড়াতে মার্জিনসহ রেশন বেছে নেওয়া হয়েছে');
    if (purpose === 'CALF') reasons.push('বাছুরের জন্য ঘাটতির ঝুঁকি এড়াতে মার্জিনসহ রেশন বেছে নেওয়া হয়েছে');
  } else if (rec === 'ECONOMY') {
    reasons.push('বাজেটের মধ্যে কেবল এই রেশনটিই সব চাহিদা পূরণ করে');
    if (purpose === 'DRY_PREGNANT' || purpose === 'CALF') reasons.push('সতর্কতা: চাহিদার সীমায় আছে, সম্ভব হলে বাজেট বাড়ানো ভালো');
  } else {
    // nothing fits: fall back to the cheapest ration that reports real numbers
    const fallback = rations.find((r) => r.result.lines.length > 0);
    if (fallback) {
      rec = fallback.tier;
      reasons.push('বাজেটে সব চাহিদা পূরণ সম্ভব নয় — সবচেয়ে কাছাকাছি রেশন দেখানো হয়েছে, ঘাটতি/ন্যূনতম খরচ দেখুন');
    } else reasons.push('রেশন তৈরি করা যায়নি — উপাদানের তালিকা/দাম যাচাই করুন');
  }
  return { rations, recommended: rec, recommendationReasons: reasons };
}
