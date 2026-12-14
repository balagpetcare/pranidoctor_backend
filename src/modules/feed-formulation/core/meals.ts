/**
 * Splits one day's ration into three meals (morning / noon / evening) and builds the acidosis-safety summary and
 * the short notices shown to the farmer. Pure functions: it only re-arranges what the optimiser already computed -
 * no new nutrient numbers are invented here.
 *
 * DRAFT: the time windows, the split shares and the per-meal concentrate ceiling are practice-based defaults that
 * the veterinarian must review (same status as the DRAFT coefficient set).
 */
import { ROUGHAGE_CLASSES } from './types.js';
import type { FormulationResult, RationLine, RationRequirement } from './types.js';
import type { FeedingPurpose } from './requirement.js';

export type MealKey = 'MORNING' | 'NOON' | 'EVENING';
export const MEAL_KEYS: readonly MealKey[] = ['MORNING', 'NOON', 'EVENING'];

export const MEAL_DRAFT = {
  windows: {
    MORNING: { from: '06:00', to: '08:00', labelBn: 'সকাল' },
    NOON: { from: '12:00', to: '14:00', labelBn: 'দুপুর' },
    EVENING: { from: '17:00', to: '19:00', labelBn: 'সন্ধ্যা' },
  },
  /** Concentrate is spread evenly: never a big "slug" at one sitting (rumen acidosis). */
  concentrateShare: { MORNING: 1 / 3, NOON: 1 / 3, EVENING: 1 / 3 },
  /** Green fodder / silage: more in the morning and evening. */
  greenShare: { MORNING: 0.4, NOON: 0.2, EVENING: 0.4 },
  /** Dry roughage (straw): more in the evening so the rumen has long fibre through the night. */
  dryShare: { MORNING: 0.3, NOON: 0.3, EVENING: 0.4 },
  /** Green + dry roughage fed as ONE mixed lot: same split for both, so the straw cannot be left behind. */
  mixedRoughageShare: { MORNING: 0.35, NOON: 0.3, EVENING: 0.35 },
  /** Ceiling for concentrate per sitting, % of body weight, as-fed. Above it, a 4th sitting is advised. */
  maxConcentrateAsFedPercentBwPerMeal: 0.7,
  /** Roughage first, concentrate this many minutes later. */
  concentrateAfterMinutes: 30,
} as const;

export type MealRole = 'ROUGHAGE' | 'CONCENTRATE';

export interface MealItem {
  code: string;
  nameBn: string;
  role: MealRole;
  asFedKg: number;
  dmKg: number;
}

export interface Meal {
  key: MealKey;
  labelBn: string;
  from: string;
  to: string;
  items: MealItem[];
  totalAsFedKg: number;
  concentrateAsFedKg: number;
  /** Short, practical hints for this sitting (order of feeding etc.). */
  tipsBn: string[];
}

export interface MealPlan {
  meals: Meal[];
  /** Largest concentrate amount in one sitting, kg as-fed, and the ceiling used (when body weight is known). */
  maxConcentrateAsFedKgPerMeal: number;
  concentrateCeilingKgPerMeal: number | null;
  overCeiling: boolean;
  notesBn: string[];
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

interface Merged {
  code: string;
  nameBn: string;
  klass: RationLine['klass'];
  asFedKg: number;
  dmKg: number;
}

function mergeByCode(lines: RationLine[]): Merged[] {
  const m = new Map<string, Merged>();
  for (const l of lines) {
    const cur = m.get(l.code);
    if (cur) {
      cur.asFedKg += l.asFedKg;
      cur.dmKg += l.dmKg;
    } else m.set(l.code, { code: l.code, nameBn: l.nameBn, klass: l.klass, asFedKg: l.asFedKg, dmKg: l.dmKg });
  }
  return [...m.values()];
}

export function buildMealPlan(result: FormulationResult, requirement: Pick<RationRequirement, 'bodyWeightKg'>): MealPlan | null {
  if (result.lines.length === 0) return null;
  const merged = mergeByCode(result.lines);
  const bw = requirement.bodyWeightKg;

  const meals: Meal[] = MEAL_KEYS.map((key) => ({
    key,
    labelBn: MEAL_DRAFT.windows[key].labelBn,
    from: MEAL_DRAFT.windows[key].from,
    to: MEAL_DRAFT.windows[key].to,
    items: [],
    totalAsFedKg: 0,
    concentrateAsFedKg: 0,
    tipsBn: [],
  }));

  const mixedRoughage = merged.some((m) => m.klass === 'DRY_ROUGHAGE') && merged.some((m) => m.klass === 'GREEN_FODDER' || m.klass === 'SILAGE');
  for (const ing of merged) {
    const isRough = ROUGHAGE_CLASSES.includes(ing.klass);
    const shares = !isRough
      ? MEAL_DRAFT.concentrateShare
      : mixedRoughage
        ? MEAL_DRAFT.mixedRoughageShare
        : ing.klass === 'DRY_ROUGHAGE'
          ? MEAL_DRAFT.dryShare
          : MEAL_DRAFT.greenShare;
    meals.forEach((meal) => {
      const f = shares[meal.key];
      const item: MealItem = {
        code: ing.code,
        nameBn: ing.nameBn,
        role: isRough ? 'ROUGHAGE' : 'CONCENTRATE',
        asFedKg: r2(ing.asFedKg * f),
        dmKg: r2(ing.dmKg * f),
      };
      if (item.asFedKg <= 0) return;
      meal.items.push(item);
      meal.totalAsFedKg = r2(meal.totalAsFedKg + item.asFedKg);
      if (!isRough) meal.concentrateAsFedKg = r2(meal.concentrateAsFedKg + item.asFedKg);
    });
  }
  // roughage first, then concentrate
  for (const meal of meals) {
    meal.items.sort((a, b) => (a.role === b.role ? 0 : a.role === 'ROUGHAGE' ? -1 : 1));
    const hasR = meal.items.some((i) => i.role === 'ROUGHAGE');
    const hasC = meal.items.some((i) => i.role === 'CONCENTRATE');
    if (mixedRoughage) meal.tipsBn.push('ঘাস ও খড় কুচি করে একসাথে মিশিয়ে দিন — আলাদা দিলে পশু শুধু ঘাস খেয়ে খড় ফেলে রাখে');
    if (hasR && hasC) meal.tipsBn.push(`আগে আঁশজাতীয় খাবার (ঘাস/খড়) দিন, ${MEAL_DRAFT.concentrateAfterMinutes} মিনিট পরে দানাদার দিন`);
    if (hasC) meal.tipsBn.push('দানাদার ভিজিয়ে বা ঘাস/খড়ের সঙ্গে মিশিয়ে দিলে ভালো; একসঙ্গে সব দানা দেবেন না');
  }

  const maxConc = Math.max(...meals.map((m) => m.concentrateAsFedKg));
  const ceiling = bw !== undefined && bw > 0 ? r2((bw * MEAL_DRAFT.maxConcentrateAsFedPercentBwPerMeal) / 100) : null;
  const over = ceiling !== null && maxConc > ceiling + 1e-6;
  const notesBn = ['সব বেলায় পরিষ্কার পানি সবসময় সামনে রাখুন', 'খাবারের সময় প্রতিদিন একই রাখার চেষ্টা করুন'];
  if (over) notesBn.push(`এক বেলায় দানাদার ${maxConc.toFixed(1)} কেজি — সীমা প্রায় ${ceiling!.toFixed(1)} কেজি; সম্ভব হলে ৪ বেলায় ভাগ করুন`);
  return { meals, maxConcentrateAsFedKgPerMeal: maxConc, concentrateCeilingKgPerMeal: ceiling, overCeiling: over, notesBn };
}

// ---------------------------------------------------------------- acidosis safety + notices

export type SafetyStatus = 'SAFE' | 'NEAR_LIMIT' | 'OVER';

export interface SafetyReport {
  concentratePercentDm: number;
  concentrateMaxPercentDm: number | null;
  roughagePercentDm: number;
  roughageMinPercentDm: number | null;
  status: SafetyStatus;
  /** true = this ration must not be put into use (fibre too low / concentrate or starchy grain too high). */
  blocked: boolean;
  /** Why it is blocked, in Bengali, for the farmer. */
  blockReasonsBn: string[];
}

/** DRAFT (vet to confirm): safety gate for a ration that is about to be used. */
export const SAFETY_GATE_DRAFT = {
  /** with green fodder in the ration, straw must be at least this share of the roughage dry matter */
  minDryShareOfRoughage: 0.25,
  /** starchy grains (maize, broken rice, wheat — not molasses) together, max share of total dry matter */
  maxStarchyGrainPercentDm: 30,
} as const;

export type NoticeLevel = 'INFO' | 'WARN' | 'DANGER';

/** `title` is the one-line chip; `detail` opens when the farmer taps it. */
export interface RationNotice {
  code: string;
  level: NoticeLevel;
  title: string;
  detail: string;
}

export function buildSafety(result: FormulationResult, requirement: RationRequirement): SafetyReport {
  const roughage = result.roughagePercentDm;
  const conc = result.lines.length === 0 ? 0 : Math.round((100 - roughage) * 10) / 10;
  const cap = requirement.concentrateMaxPercentDm ?? null;
  let status: SafetyStatus = 'SAFE';
  if (cap !== null && result.lines.length > 0) {
    if (conc > cap + 0.5) status = 'OVER';
    else if (conc >= cap - 5) status = 'NEAR_LIMIT';
  }
  const reasons: string[] = [];
  if (result.lines.length > 0) {
    if (status === 'OVER') reasons.push(`দানাদার ${conc.toFixed(0)}% — সীমা ${cap?.toFixed(0)}% পেরিয়েছে (অ্যাসিডোসিসের ঝুঁকি)`);
    const rMin = requirement.roughageMinPercentDm ?? null;
    if (rMin !== null && roughage < rMin - 0.5) reasons.push(`আঁশ (ঘাস-খড়) ${roughage.toFixed(0)}% — কমপক্ষে ${rMin.toFixed(0)}% লাগবে`);
    const dryDm = result.lines.filter((l) => l.klass === 'DRY_ROUGHAGE').reduce((a, l) => a + l.dmKg, 0);
    const greenDm = result.lines.filter((l) => l.klass === 'GREEN_FODDER' || l.klass === 'SILAGE').reduce((a, l) => a + l.dmKg, 0);
    if (greenDm > 0 && dryDm / (greenDm + dryDm) < SAFETY_GATE_DRAFT.minDryShareOfRoughage - 1e-3) {
      reasons.push('ঘাসের তুলনায় খড় খুব কম — খড় বাড়ান (খড়ে আঁশ বেশি, রোমন্থনে সাহায্য করে)');
    }
    const grainPct = result.lines.filter((l) => l.klass === 'ENERGY_CONCENTRATE' && !l.code.toUpperCase().includes('MOLASSES')).reduce((a, l) => a + l.percentDm, 0);
    if (grainPct > SAFETY_GATE_DRAFT.maxStarchyGrainPercentDm + 0.5) reasons.push(`ভুট্টা/দানা ${grainPct.toFixed(0)}% — ${SAFETY_GATE_DRAFT.maxStarchyGrainPercentDm}% এর বেশি হলে পেটে অ্যাসিড জমে`);
  }
  return {
    concentratePercentDm: conc,
    concentrateMaxPercentDm: cap,
    roughagePercentDm: roughage,
    roughageMinPercentDm: requirement.roughageMinPercentDm ?? null,
    status,
    blocked: reasons.length > 0,
    blockReasonsBn: reasons,
  };
}

export interface NoticeContext {
  purpose: FeedingPurpose;
  budgetTkPerDay?: number | undefined;
  hasAlternatives: boolean;
}

export function buildNotices(result: FormulationResult, _requirement: RationRequirement, safety: SafetyReport, meals: MealPlan | null, ctx: NoticeContext): RationNotice[] {
  const n: RationNotice[] = [];
  if (result.lines.length === 0) return n;

  if (safety.concentrateMaxPercentDm !== null) {
    const base = `এই রেশনে দানাদার (দানা, খৈল, ভুসি, কোম্পানির খাবার) শুকনো ওজনের ${safety.concentratePercentDm.toFixed(0)}%, সীমা ${safety.concentrateMaxPercentDm.toFixed(0)}%। বেশি দানাদার দিলে পাকস্থলীতে অ্যাসিড জমে অ্যাসিডোসিস হয় (পেট ফোলা, গোবর পাতলা, খাওয়া কমে যাওয়া)। তাই বাজেট বেশি হলেও দানাদার এই সীমার ওপরে বাড়ানো হয় না।`;
    if (safety.status === 'OVER') n.push({ code: 'ACIDOSIS_OVER', level: 'DANGER', title: 'দানাদার সীমার বেশি — অ্যাসিডোসিসের ঝুঁকি', detail: `${base} বাধ্যতামূলক খাবারের তালিকা কমিয়ে দেখুন বা ডাক্তারের পরামর্শ নিন।` });
    else if (safety.status === 'NEAR_LIMIT') n.push({ code: 'ACIDOSIS_NEAR', level: 'WARN', title: 'দানাদার সীমার কাছাকাছি', detail: `${base} খাবার ধীরে ধীরে বাড়ান এবং গোবর পাতলা হলে দানাদার কমান।` });
    else n.push({ code: 'ACIDOSIS_OK', level: 'INFO', title: 'দানাদার নিরাপদ সীমায়', detail: base });
  }

  if (result.status === 'BUDGET_TOO_LOW' && result.minCostTk !== undefined && ctx.budgetTkPerDay !== undefined) {
    n.push({
      code: 'BUDGET_BELOW_MIN',
      level: 'WARN',
      title: 'বাজেটের চেয়ে বেশি খরচ',
      detail: `চাহিদা পূরণে ন্যূনতম খরচ দৈনিক ${result.minCostTk.toFixed(1)} টাকা, কিন্তু বাজেট ${ctx.budgetTkPerDay.toFixed(1)} টাকা। খাবার কম দিলে প্রাণীর ক্ষতি হয়, তাই ন্যূনতম চাহিদা পূরণ করা রেশনই দেখানো হয়েছে। খরচ কমাতে নিজের মজুত বা সস্তা উপাদান (যেমন ঘাস) ব্যবহার করুন।`,
    });
  }
  if (result.status === 'OPTIMAL' && ctx.budgetTkPerDay !== undefined && ctx.budgetTkPerDay > result.totals.costTk * 1.25) {
    n.push({
      code: 'BUDGET_NOT_FULLY_USED',
      level: 'INFO',
      title: 'বাজেটের পুরোটা লাগছে না',
      detail: `চাহিদা পূরণে দৈনিক ${result.totals.costTk.toFixed(1)} টাকাই যথেষ্ট; বাজেট ${ctx.budgetTkPerDay.toFixed(1)} টাকা। বেশি টাকা থাকলেও দানাদার বাড়ানো হয় না, কারণ তাতে অ্যাসিডোসিসের ঝুঁকি বাড়ে। বাড়তি টাকা ভালো মানের ঘাস বা সাইলেজে ব্যবহার করা ভালো।`,
    });
  }
  if (result.status === 'RELAXED') {
    n.push({ code: 'REQUIREMENT_SHORT', level: 'WARN', title: 'সব চাহিদা পূরণ হয়নি', detail: 'নিরাপদ সীমার ভেতরে থেকে সব পুষ্টি মেলানো যায়নি (ঘাটতির তালিকা দেখুন)। ভালো মানের ঘাস/সাইলেজ বা খৈল যোগ করলে মিলতে পারে।' });
  }
  if (meals?.overCeiling) {
    n.push({ code: 'MEAL_CONCENTRATE_HIGH', level: 'WARN', title: 'এক বেলায় দানাদার বেশি', detail: `এক বেলায় সর্বোচ্চ ${meals.maxConcentrateAsFedKgPerMeal.toFixed(1)} কেজি দানাদার পড়ছে (সীমা প্রায় ${meals.concentrateCeilingKgPerMeal?.toFixed(1)} কেজি)। দিনে ৪ বার ভাগ করে দিন, নইলে অ্যাসিডোসিসের ঝুঁকি।` });
  }
  if (ctx.hasAlternatives) {
    n.push({ code: 'ROUGHAGE_ALTERNATIVE', level: 'INFO', title: 'ঘাস না থাকলে খড় দিয়ে চলবে', detail: 'ঘাস ও খড়ের একটি না থাকলে অন্যটি দিয়ে একই চাহিদা মেটানোর বিকল্প রেশন নিচে দেওয়া আছে।' });
  }
  n.push({ code: 'CHANGEOVER', level: 'INFO', title: 'খাবার বদলাতে হবে ধীরে ধীরে', detail: 'আগের খাবার থেকে এই রেশনে ৭–১৪ দিনে ধীরে ধীরে যান (পুরোনো কমান, নতুন বাড়ান)। হঠাৎ বদলালে অ্যাসিডোসিস ও পেটের সমস্যা হতে পারে।' });
  return n;
}
