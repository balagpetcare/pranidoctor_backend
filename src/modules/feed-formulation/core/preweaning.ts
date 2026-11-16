/**
 * Feeding schedule for calves from birth to weaning (pure, no DB).
 *
 * A calf under ~3 months is not a functioning ruminant yet: its energy comes from colostrum / milk, and the
 * rumen is started with a calf starter. So this is an age-based SCHEDULE (milk litres, starter, forage, water,
 * weaning criteria) — not a least-cost ration. Only the starter mix is formulated by the LP engine, against
 * the targets returned here.
 *
 * STATUS: DRAFT — every number in `PreWeaningCoefficients` must be reviewed by the veterinarian before use.
 */
import type { RationRequirement } from './types.js';
import type { AgeBand, RequirementCoefficients } from './requirement.js';

export type PreWeaningPhase = 'COLOSTRUM' | 'TRANSITION' | 'MILK_AND_STARTER' | 'WEANING_TAPER' | 'WEANING_READY' | 'WEANED';
export type MilkKind = 'COLOSTRUM' | 'TRANSITION_MILK' | 'WHOLE_MILK' | 'NONE';

export interface PreWeaningInput {
  /** Age in days (0 = day of birth). */
  ageDays: number;
  bodyWeightKg: number;
}

export interface PreWeaningPlan {
  coefficientVersion: string;
  ageDays: number;
  phase: PreWeaningPhase;
  milk: { kind: MilkKind; litersPerDay: number; feedsPerDay: number; litersPerFeed: number; firstFeedLiters?: number };
  starter: { asFedKgPerDay: number; dmKgPerDay: number; requirement: RationRequirement | null };
  /** Green or dry forage, kg DM per day (small amount, only after the rumen has started). */
  forageDmKgPerDay: number;
  water: { offered: boolean; message: string };
  weaning: { earliestDay: number; usualDay: number; daysToUsualDay: number; starterKgThreshold: number; message: string };
  /** Bengali, farmer-facing. */
  notes: string[];
  warnings: string[];
}

const DM_STARTER = 0.88; // calf starter is ~88 % dry matter
const round = (v: number, d = 2): number => Math.round(v * 10 ** d) / 10 ** d;

function bandValue(bands: AgeBand[], day: number): number {
  let v = 0;
  for (const b of bands) if (day >= b.fromDay) v = b.value;
  return v;
}

export function validatePreWeaningInput(i: PreWeaningInput): string[] {
  const p: string[] = [];
  if (!(Number.isFinite(i.ageDays) && i.ageDays >= 0 && i.ageDays <= 180)) p.push('ageDays must be between 0 and 180');
  if (!(Number.isFinite(i.bodyWeightKg) && i.bodyWeightKg >= 10 && i.bodyWeightKg <= 150)) p.push('bodyWeightKg must be between 10 and 150 for a pre-weaning calf');
  return p;
}

export function computePreWeaning(i: PreWeaningInput, c: RequirementCoefficients): PreWeaningPlan {
  const bad = validatePreWeaningInput(i);
  if (bad.length > 0) throw new Error(bad.join('; '));
  const w = c.preWeaning;
  const day = Math.floor(i.ageDays);
  const bw = i.bodyWeightKg;
  const warnings: string[] = [];
  const notes: string[] = [];

  const taperStart = w.weaningDayDefault - w.weaningTaperDays;
  const wholeMilkLiters = Math.min((w.milkPercentBw / 100) * bw, w.milkMaxLitersPerDay);
  const feeds = day < 14 ? w.feedsPerDayEarly : w.feedsPerDayLater;

  let phase: PreWeaningPhase;
  let kind: MilkKind;
  let liters: number;
  if (day === 0) {
    phase = 'COLOSTRUM';
    kind = 'COLOSTRUM';
    liters = (w.colostrumPercentBw / 100) * bw;
  } else if (day < w.colostrumDays) {
    phase = 'TRANSITION';
    kind = 'TRANSITION_MILK';
    liters = wholeMilkLiters;
  } else if (day < taperStart) {
    phase = 'MILK_AND_STARTER';
    kind = 'WHOLE_MILK';
    liters = wholeMilkLiters;
  } else if (day < w.weaningDayDefault) {
    phase = 'WEANING_TAPER';
    kind = 'WHOLE_MILK';
    liters = wholeMilkLiters / 2;
  } else if (day < w.weaningDayDefault + 14) {
    phase = 'WEANING_READY';
    kind = 'NONE';
    liters = 0;
  } else {
    phase = 'WEANED';
    kind = 'NONE';
    liters = 0;
  }
  const feedsPerDay = kind === 'NONE' ? 0 : day === 0 ? Math.max(w.feedsPerDayEarly, 3) : feeds;
  liters = Math.max(0, liters);
  const milk: PreWeaningPlan['milk'] = {
    kind,
    litersPerDay: round(liters),
    feedsPerDay,
    litersPerFeed: feedsPerDay > 0 ? round(liters / feedsPerDay) : 0,
    ...(day === 0 ? { firstFeedLiters: round((w.colostrumFirstFeedPercentBw / 100) * bw) } : {}),
  };

  // ---- starter (as-fed % of body weight by age); the LP engine formulates the mix for this DM intake
  const starterAsFed = kind === 'COLOSTRUM' ? 0 : (bandValue(w.starterPercentBwByAge, day) / 100) * bw;
  const starterDm = starterAsFed * DM_STARTER;
  const st = w.starter;
  const starterRequirement: RationRequirement | null =
    starterDm > 0
      ? {
          dmIntakeKg: round(starterDm, 3),
          minimums: { cp: st.cpMin, tdn: st.tdnMin, ndf: st.ndfMin, ca: Math.max(c.caMin, 0.6), p: Math.max(c.pMin, 0.4) },
          maximums: { ndf: st.ndfMax },
          roughageMinPercentDm: 0,
          roughageMaxPercentDm: st.roughageMax,
        }
      : null;

  const forageDm = (bandValue(w.foragePercentBwDmByAge, day) / 100) * bw;

  // ---- water
  const waterOffered = day >= w.waterFromDay;
  const water = {
    offered: waterOffered,
    message: waterOffered
      ? 'পরিষ্কার, তাজা পানি সবসময় সামনে রাখুন (দুধের পরেও আলাদা পানি দিন)।'
      : `জন্মের প্রথম ${w.waterFromDay} দিন শাল দুধ/দুধই যথেষ্ট; ${w.waterFromDay} দিন বয়স থেকে আলাদা পানি দিন।`,
  };

  // ---- weaning
  const daysToUsual = Math.max(0, w.weaningDayDefault - day);
  const weaning = {
    earliestDay: w.weaningDayMin,
    usualDay: w.weaningDayDefault,
    daysToUsualDay: daysToUsual,
    starterKgThreshold: w.weaningStarterKgThreshold,
    message: `দুধ ছাড়ানো সাধারণত ${w.weaningDayDefault} দিনে (সবচেয়ে আগে ${w.weaningDayMin} দিনের পরে), যখন বাছুর টানা ৩ দিন প্রতিদিন কমপক্ষে ${w.weaningStarterKgThreshold} কেজি স্টার্টার খায়। তার আগে দুধ বন্ধ করবেন না।`,
  };

  // ---- Bengali notes by phase
  if (phase === 'COLOSTRUM') {
    notes.push(`জন্মের ১–২ ঘণ্টার মধ্যে প্রথমবার শাল দুধ (খীস) দিন: প্রায় ${milk.firstFeedLiters} লিটার। প্রথম ২৪ ঘণ্টায় মোট প্রায় ${milk.litersPerDay} লিটার, ${feedsPerDay} ভাগে।`);
    notes.push('প্রথম ৬ ঘণ্টা সবচেয়ে গুরুত্বপূর্ণ — এ সময় শাল দুধ সবচেয়ে বেশি রোগ-প্রতিরোধ দেয়। নাভি জীবাণুনাশক দিয়ে পরিষ্কার করুন।');
  } else if (phase === 'TRANSITION') {
    notes.push(`শাল দুধ/প্রথম কয়েক দিনের দুধ দিন: দিনে প্রায় ${milk.litersPerDay} লিটার, ${feedsPerDay} বারে (প্রতিবার ${milk.litersPerFeed} লিটার)।`);
  } else if (phase === 'MILK_AND_STARTER') {
    notes.push(`দুধ: দিনে প্রায় ${milk.litersPerDay} লিটার, ${feedsPerDay} বারে (প্রতিবার ${milk.litersPerFeed} লিটার)। দুধ গরম/ঠান্ডা নয়, শরীরের তাপমাত্রার কাছাকাছি দিন।`);
    if (starterAsFed > 0) notes.push(`স্টার্টার (দানাদার): দিনে প্রায় ${round(starterAsFed)} কেজি, অল্প অল্প করে তাজা দিন; বাসি/ভেজা স্টার্টার ফেলে দিন।`);
    else notes.push(`স্টার্টার ৭ দিন বয়স থেকে শুরু করুন — ছোট পাত্রে অল্প করে দিন, বাছুর নিজে চেখে অভ্যস্ত হবে।`);
  } else if (phase === 'WEANING_TAPER') {
    notes.push(`দুধ ছাড়ানোর প্রস্তুতি: দুধ অর্ধেকে নামান (দিনে প্রায় ${milk.litersPerDay} লিটার)। স্টার্টার বাড়ান।`);
  } else if (phase === 'WEANING_READY') {
    notes.push('দুধ ছাড়ানোর সময়: স্টার্টার খাওয়া যথেষ্ট হলে দুধ বন্ধ করুন, না হলে আরও কয়েক দিন অল্প দুধ দিন।');
  } else {
    notes.push('এই বয়সে বাছুর রেশনের হিসাবে চলে — "৩ মাসের বেশি বাছুর" সেকশনে রেশন হিসাব করুন।');
  }
  if (forageDm > 0) notes.push(`নরম কাঁচা ঘাস/ভালো খড় অল্প করে দিন: দিনে শুকনো হিসেবে প্রায় ${round(forageDm)} কেজি (কাঁচা ঘাসে প্রায় ৪–৫ গুণ)।`);
  if (milk.kind !== 'NONE' && day >= 1) notes.push('দুধ পানের পাত্র/বোতল প্রতিবার ধুয়ে নিন — অপরিষ্কার পাত্রই ডায়রিয়ার বড় কারণ।');

  if (bw < 20 && day > 10) warnings.push('বয়সের তুলনায় ওজন কম — পশু চিকিৎসকের পরামর্শ নিন।');
  if (day > w.weaningDayDefault + 14) warnings.push('পুরো বয়সে দুধ ছাড়ানোর কথা — রেশন সেকশনে যান।');

  return {
    coefficientVersion: c.version,
    ageDays: day,
    phase,
    milk,
    starter: { asFedKgPerDay: round(starterAsFed), dmKgPerDay: round(starterDm, 3), requirement: starterRequirement },
    forageDmKgPerDay: round(forageDm),
    water,
    weaning,
    notes,
    warnings,
  };
}
