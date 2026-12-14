/**
 * DRAFT ingredient profiles for the whole seeded catalogue (40 feeds): the nutrition values that were missing and the
 * per-purpose usage LIMITS the engine must obey. Written 2026-11-30 for the vet to confirm — every number here is a
 * starting point from the usual ruminant-nutrition guidance (NRC / ICAR-NIANP / Feedipedia), NOT a verified standard.
 *
 *  - Composition is only filled where the catalogue was empty or the item was never engine-usable. Values that are already
 *    verified in the catalogue are NOT repeated here (a profile overrides per field).
 *  - Limits are an upper bound only. A forced minimum would make the engine use a feed that the ration does not need
 *    (higher cost, sometimes no solution), so no minimum is set; the engine's own fibre / grain rules already guarantee the
 *    roughage floor and the concentrate ceiling.
 *  - The engine applies the MOST RESTRICTIVE of: the catalogue cap, the admin cap and the purpose cap.
 */
import type { CompositionValues, EvidenceLevel, IngredientLimits, IngredientProfile, LimitSet } from './ingredient-config.js';
import type { FeedingPurpose } from './requirement.js';

export const DRAFT_PROFILE_ACTOR = 'system:feed-profile-draft-2026-11';
export const DRAFT_PROFILE_REASON = 'প্রাথমিক খসড়া: সব উপাদানের ফাঁকা পুষ্টিমান ও উদ্দেশ্য-ভিত্তিক সীমা (ভেটের যাচাই বাকি)';

type Shares = Partial<Record<'D' | 'F' | 'G' | 'C' | 'P' | 'O' | 'H', number>>;

const PURPOSE_OF: Record<keyof Shares, FeedingPurpose> = {
  D: 'DAIRY',
  F: 'FATTENING',
  G: 'GROWING',
  C: 'CALF',
  P: 'DRY_PREGNANT',
  O: 'DRY_OPEN',
  H: 'HEIFER',
};

/**
 * Max share of the ration dry matter: `general` + per purpose (D dairy, F fattening, G growing, C calf, P dry-pregnant,
 * O dry-open, H heifer). The engine takes the MOST RESTRICTIVE of the general and the purpose cap, so the general cap
 * is raised to the largest purpose cap — otherwise a looser purpose value (e.g. straw for dry cows) could never apply.
 */
function limits(general: number, byPurpose: Shares, kgPer100kgBw?: number): IngredientLimits {
  const byP: Partial<Record<FeedingPurpose, LimitSet>> = {};
  for (const [k, v] of Object.entries(byPurpose) as [keyof Shares, number][]) byP[PURPOSE_OF[k]] = { maxPercentDm: v };
  return {
    maxPercentDm: Math.max(general, ...Object.values(byPurpose)),
    ...(kgPer100kgBw !== undefined ? { maxKgPer100kgBw: kgPer100kgBw } : {}),
    byPurpose: byP,
  };
}

interface Draft {
  code: string;
  limits: IngredientLimits;
  noteBn: string;
  /** Only the fields that were empty in the catalogue. */
  fill?: { composition: CompositionValues; evidence: EvidenceLevel; sourceNote: string };
}

const SEED_NOTE = 'প্রাথমিক সিড-ডাটা (BLRI/স্থানীয় ফিড টেবিলের আনুমানিক মান); ল্যাব রিপোর্ট বা Feedipedia টেবিলে যাচাই বাকি';
const LABEL_NOTE = 'বাজারের কম্পাউন্ড গরুর ফিডের সাধারণ মান (ব্যাগের লেবেল দেখুন); এই কোম্পানির নিজস্ব মান পেলে বদলে দিন';

export const DRAFT_INGREDIENT_PROFILES: Draft[] = [
  // ---------------------------------------------------------------- dry roughage
  { code: 'BD_RICE_STRAW', limits: limits(50, { D: 35, F: 40, G: 40, C: 15, P: 45, O: 65, H: 45 }, 2.5), noteBn: 'হজমযোগ্যতা কম; বেশি উৎপাদনশীল গাভীতে কম, শুষ্ক গরুতে বেশি চলে' },
  { code: 'BD_WHEAT_STRAW', limits: limits(50, { D: 35, F: 40, G: 40, C: 15, P: 45, O: 65, H: 45 }, 2.5), noteBn: 'ধানের খড়ের মতো; ছত্রাক-ধরা খড় নয়' },
  {
    code: 'BD_CHICKPEA_HUSK',
    limits: limits(30, { D: 20, F: 25, G: 25, C: 10, P: 30, O: 40, H: 30 }, 1.5),
    noteBn: 'ADF বেশি, হজমযোগ্যতা কম — আঁশের উৎস হিসেবে সীমিত',
    fill: { composition: { caPercent: 0.4, pPercent: 0.1 }, evidence: 'PROXY', sourceNote: 'Ca/P ছিল না; ছোলার খোসার আনুমানিক মান (Feedipedia-তে তালিকাভুক্ত নয়) — ল্যাবে যাচাই বাকি' },
  },
  // ---------------------------------------------------------------- green fodder
  { code: 'BD_NAPIER_GRASS', limits: limits(80, { C: 40 }, 10), noteBn: '৬০ দিনের বেশি বয়সী ঘাসে আঁশ বাড়ে, পুষ্টি কমে — ৪০–৫০ দিনে কাটা ভালো' },
  {
    code: 'BD_GERMAN_GRASS',
    limits: limits(80, { C: 40 }, 10),
    noteBn: 'কাঁচা ঘাস — অতিরিক্ত পানি; বাছুরে অল্প',
    fill: { composition: { dmPercent: 18, cpPercent: 8, tdnPercent: 52, ndfPercent: 68, adfPercent: 40, caPercent: 0.35, pPercent: 0.22, meValueMjPerKg: 8 }, evidence: 'ESTIMATE', sourceNote: SEED_NOTE },
  },
  { code: 'BD_PARA_GRASS', limits: limits(80, { C: 40 }, 10), noteBn: 'কাঁচা ঘাস; জলাভূমির ঘাসে পরজীবী-ঝুঁকি, ধুয়ে/শুকিয়ে দিন' },
  { code: 'BD_NATIVE_GRASS', limits: limits(80, { C: 40 }, 10), noteBn: 'মাঠের মিশ্র ঘাস; কীটনাশক-মুক্ত জায়গার ঘাস' },
  { code: 'BD_BERMUDA_GRASS', limits: limits(80, { C: 40 }, 10), noteBn: 'দূর্বা/মাঠের ঘাস' },
  { code: 'BD_MAIZE_GREEN', limits: limits(70, { C: 30 }, 9), noteBn: 'সবুজ ভুট্টা গাছ; ভুট্টা-ক্ষেত বিষমুক্ত কি না দেখুন' },
  { code: 'BD_SORGHUM_GREEN', limits: limits(40, { C: 0, G: 35, P: 35 }, 6), noteBn: 'কচি বা খরায় ভোগা জোয়ারে HCN/নাইট্রেট বিষ — ৬০ সেমির কম হলে দেবেন না; শুকিয়ে বা সাইলেজ করে দিন' },
  { code: 'BD_SUGARCANE_TOPS', limits: limits(40, { D: 30, C: 15 }, 6), noteBn: 'প্রোটিন কম; খৈল/ইউরিয়ার সাথে মিলিয়ে দিন' },
  {
    code: 'BD_BANANA_STEM',
    limits: limits(25, { D: 15, F: 20, G: 20, C: 0, P: 20, O: 40, H: 20 }, 4),
    noteBn: 'পুষ্টি কম, পানি বেশি — পরিপূরক আঁশ/পানির উৎস হিসেবে',
    fill: { composition: { dmPercent: 8, cpPercent: 4, tdnPercent: 45, ndfPercent: 55, adfPercent: 35, caPercent: 0.5, pPercent: 0.15, meValueMjPerKg: 6.5 }, evidence: 'ESTIMATE', sourceNote: SEED_NOTE },
  },
  { code: 'BD_WATER_HYACINTH', limits: limits(15, { D: 10, F: 10, G: 10, C: 0, P: 10, O: 15, H: 10 }, 3), noteBn: 'দূষিত পানির কচুরিপানায় ভারী ধাতু জমে — পরিষ্কার পানির, ধুয়ে, অল্প দিন' },
  // ---------------------------------------------------------------- silage
  { code: 'BD_MAIZE_SILAGE', limits: limits(60, { G: 50, C: 20, P: 50, O: 50, H: 50 }, 8), noteBn: 'ভালো মানের (টক-মিষ্টি গন্ধ, ছত্রাকহীন) সাইলেজ; হঠাৎ বাড়াবেন না' },
  // ---------------------------------------------------------------- energy concentrates
  { code: 'BD_MAIZE_BROKEN', limits: limits(30, { D: 25, F: 35, G: 30, C: 40, P: 15, O: 10, H: 25 }, 2), noteBn: 'স্টার্চ বেশি — অ্যাসিডোসিস ঝুঁকি; মোটা ভাঙা, ধাপে ধাপে বাড়ান' },
  { code: 'BD_WHEAT_GRAIN', limits: limits(25, { D: 20, F: 30, G: 25, C: 30, P: 12, O: 8, H: 20 }, 1.2), noteBn: 'দ্রুত গাঁজে — অ্যাসিডোসিস ঝুঁকি; গুঁড়া নয়, মোটা ভাঙা' },
  { code: 'BD_BROKEN_RICE', limits: limits(25, { D: 20, F: 30, G: 25, C: 35, P: 12, O: 8, H: 20 }, 1.2), noteBn: 'খুদে স্টার্চ খুব বেশি — অ্যাসিডোসিস ঝুঁকি' },
  { code: 'BD_MOLASSES', limits: limits(8, { F: 10, C: 5, P: 5, O: 5 }, 0.5), noteBn: 'বেশি দিলে পাতলা পায়খানা; ৫০০ কেজি গরুতে ২.৫ কেজির বেশি নয়',
    fill: { composition: { ndfPercent: 0, adfPercent: 0 }, evidence: 'VERIFIED', sourceNote: 'চিনির উপজাত — আঁশ নেই (Feedipedia node 12341); NDF/ADF=০ না দিলে আঁশের সীমা থাকা রেশনে এটি বাদ পড়ে যেত' } },
  // ---------------------------------------------------------------- by-products
  { code: 'BD_WHEAT_BRAN', limits: limits(35, { G: 30, C: 30, P: 25, O: 20, H: 30 }, 1.5), noteBn: 'ফসফরাস বেশি, ক্যালসিয়াম কম — Ca:P ভারসাম্য দেখুন' },
  { code: 'BD_RICE_BRAN', limits: limits(30, { G: 25, C: 25, P: 20, O: 15, H: 25 }, 1.2), noteBn: 'ডি-অয়েল্ড কুঁড়া; টক/তেতো গন্ধের পুরোনো কুঁড়া নয়' },
  { code: 'BD_RICE_POLISH', limits: limits(20, { D: 15, G: 15, C: 15, P: 12, O: 10, H: 15 }, 0.8), noteBn: 'তেল/চর্বি বেশি — বেশি দিলে হজম ও দুধের চর্বিতে সমস্যা' },
  { code: 'BD_MAIZE_BRAN', limits: limits(30, { G: 25, C: 25, P: 20, O: 15, H: 25 }, 1.2), noteBn: 'ছত্রাক/অ্যাফ্লাটক্সিন যাচাই করে দিন; আঁশযুক্ত রেশনের সাথে' },
  // ---------------------------------------------------------------- protein concentrates
  { code: 'BD_DDGS', limits: limits(25, { D: 20, G: 20, C: 15, P: 15, O: 10, H: 20 }, 1), noteBn: 'সালফার ও চর্বি বেশি; ব্যাচভেদে মান আলাদা' },
  { code: 'BD_MUSTARD_CAKE', limits: limits(15, { G: 12, C: 8, P: 8, O: 5, H: 12 }, 0.5), noteBn: 'গ্লুকোসিনোলেট — বেশি দিলে রুচি ও থাইরয়েডে সমস্যা; গর্ভাবস্থায় কম' },
  { code: 'BD_SOYBEAN_MEAL', limits: limits(20, { C: 15, P: 12, O: 8, H: 18 }, 0.8), noteBn: 'উচ্চ প্রোটিন; দামি — প্রয়োজন অনুযায়ী' },
  { code: 'BD_SESAME_CAKE', limits: limits(15, { G: 12, C: 8, P: 10, O: 6, H: 12 }, 0.5), noteBn: 'ক্যালসিয়াম বেশি; অক্সালেট আছে, সীমিত' },
  { code: 'BD_FISH_MEAL', limits: limits(6, { D: 4, F: 5, G: 5, C: 3, P: 3, O: 2, H: 4 }, 0.15), noteBn: 'বেশি দিলে দুধে মাছের গন্ধ; লবণ-ছাই বেশি; দামি',
    fill: { composition: { ndfPercent: 0, adfPercent: 0 }, evidence: 'PROXY', sourceNote: 'মাছের গুঁড়ায় আঁশ নেই (প্রোটিন-ছাই খাদ্য); NDF/ADF=০ না দিলে আঁশের সীমা থাকা রেশনে এটি বাদ পড়ে যেত' } },
  { code: 'BD_COCONUT_CAKE', limits: limits(20, { G: 15, C: 10, P: 12, O: 8, H: 15 }, 0.6), noteBn: 'আঁশ বেশি, প্রোটিন মাঝারি; ছত্রাকহীন' },
  { code: 'BD_GROUNDNUT_CAKE', limits: limits(12, { D: 10, G: 10, C: 5, P: 6, O: 4, H: 8 }, 0.4), noteBn: 'অ্যাফ্লাটক্সিন ঝুঁকি — শুধু শুকনো, ছত্রাকমুক্ত খৈল; দুধেল গাভীতে কম' },
  {
    code: 'BD_LINSEED_CAKE',
    limits: limits(15, { G: 12, C: 8, P: 10, O: 6, H: 12 }, 0.5),
    noteBn: 'মিউসিলেজ আছে; সীমিত',
    fill: { composition: { dmPercent: 90, cpPercent: 35, tdnPercent: 78, ndfPercent: 22, adfPercent: 12, caPercent: 0.4, pPercent: 0.8, meValueMjPerKg: 12.8 }, evidence: 'ESTIMATE', sourceNote: SEED_NOTE },
  },
  // ---------------------------------------------------------------- compound feeds
  {
    code: 'BD_FEED_ACI_CATTLE',
    limits: limits(50, { F: 60, C: 60, P: 35, O: 20, H: 45 }, 2.5),
    noteBn: 'কম্পাউন্ড দানাদার — আঁশের ভিত্তি রেখে দিন',
    fill: { composition: { caPercent: 1, pPercent: 0.6 }, evidence: 'PROXY', sourceNote: LABEL_NOTE },
  },
  {
    code: 'BD_FEED_PROVITA_CATTLE',
    limits: limits(50, { F: 60, C: 60, P: 35, O: 20, H: 45 }, 2.5),
    noteBn: 'কম্পাউন্ড দানাদার — আঁশের ভিত্তি রেখে দিন',
    fill: { composition: { caPercent: 1, pPercent: 0.6 }, evidence: 'PROXY', sourceNote: LABEL_NOTE },
  },
  {
    code: 'BD_FEED_LALTEER_CATTLE',
    limits: limits(50, { F: 60, C: 60, P: 35, O: 20, H: 45 }, 2.5),
    noteBn: 'কম্পাউন্ড দানাদার — আঁশের ভিত্তি রেখে দিন',
    fill: { composition: { caPercent: 1, pPercent: 0.6 }, evidence: 'PROXY', sourceNote: LABEL_NOTE },
  },
  {
    code: 'BD_FEED_FRESH_CATTLE',
    limits: limits(50, { F: 60, C: 60, P: 35, O: 20, H: 45 }, 2.5),
    noteBn: 'কম্পাউন্ড দানাদার — আঁশের ভিত্তি রেখে দিন',
    fill: { composition: { caPercent: 1, pPercent: 0.6 }, evidence: 'PROXY', sourceNote: LABEL_NOTE },
  },
  {
    code: 'BD_FEED_INDEX_CATTLE',
    limits: limits(50, { F: 60, C: 60, P: 35, O: 20, H: 45 }, 2.5),
    noteBn: 'কম্পাউন্ড দানাদার — আঁশের ভিত্তি রেখে দিন',
    fill: { composition: { caPercent: 1, pPercent: 0.6 }, evidence: 'PROXY', sourceNote: LABEL_NOTE },
  },
  {
    code: 'BD_CATTLE_FEED_PELLET',
    limits: limits(50, { F: 60, C: 60, P: 35, O: 20, H: 45 }, 2.5),
    noteBn: 'সাধারণ গরুর পেলেট; ব্যাগের লেবেলের মান পেলে বদলান',
    fill: { composition: { dmPercent: 88, cpPercent: 16, tdnPercent: 72, ndfPercent: 25, adfPercent: 12, caPercent: 1, pPercent: 0.5, meValueMjPerKg: 11.5 }, evidence: 'ESTIMATE', sourceNote: SEED_NOTE },
  },
  {
    code: 'BD_DAIRY_FEED',
    limits: limits(50, { F: 60, C: 60, P: 35, O: 20, H: 45 }, 2.5),
    noteBn: 'দুগ্ধ ফিড; ব্যাগের লেবেলের মান পেলে বদলান',
    fill: { composition: { dmPercent: 88, cpPercent: 18, tdnPercent: 75, ndfPercent: 22, adfPercent: 10, caPercent: 1.2, pPercent: 0.6, meValueMjPerKg: 12 }, evidence: 'ESTIMATE', sourceNote: SEED_NOTE },
  },
  // ---------------------------------------------------------------- minerals
  {
    code: 'BD_DCP',
    limits: limits(2, { C: 1 }, 0.04),
    noteBn: 'ক্যালসিয়াম-ফসফরাসের উৎস; দিনে ১৫০ গ্রামের বেশি নয় (বড় গরু)',
    fill: { composition: { dmPercent: 98, cpPercent: 0, tdnPercent: 0, ndfPercent: 0, adfPercent: 0, caPercent: 22, pPercent: 18, meValueMjPerKg: 0 }, evidence: 'PROXY', sourceNote: 'ফিড-গ্রেড ডাইক্যালসিয়াম ফসফেটের সাধারণ মান (Ca ≈ ২২%, P ≈ ১৮%); ব্যাগের লেবেলে মিলিয়ে নিন' },
  },
  {
    code: 'BD_CALCIUM',
    limits: limits(2, { C: 1 }, 0.04),
    noteBn: 'শুধু ক্যালসিয়ামের উৎস (চুনাপাথর/ক্যালসিয়াম কার্বোনেট); ফসফরাস নেই — ডিসিপির সঙ্গে ক্যালসিয়াম-ফসফরাসের ভারসাম্য ঠিক করতে কাজে লাগে',
    fill: { composition: { dmPercent: 98, cpPercent: 0, tdnPercent: 0, ndfPercent: 0, adfPercent: 0, caPercent: 36, pPercent: 0, meValueMjPerKg: 0 }, evidence: 'ESTIMATE', sourceNote: 'ফিড-গ্রেড চুনাপাথরের সাধারণ মান (Ca ≈ ৩৬%, P ≈ ০); ব্যাগের লেবেলে যাচাই বাকি' },
  },
  {
    code: 'BD_MINERAL_MIX',
    limits: limits(1.5, { C: 1 }, 0.03),
    noteBn: 'ব্র্যান্ডভেদে মান আলাদা — লেবেল ও কোম্পানির ডোজ মানুন',
    fill: { composition: { dmPercent: 98, cpPercent: 0, tdnPercent: 0, ndfPercent: 0, adfPercent: 0, caPercent: 15, pPercent: 8, meValueMjPerKg: 0 }, evidence: 'ESTIMATE', sourceNote: 'বাজারের সাধারণ খনিজ মিশ্রণের আনুমানিক Ca/P; ব্র্যান্ডের লেবেলে যাচাই বাকি' },
  },
  {
    code: 'BD_SALT',
    limits: limits(1, { C: 0.5 }, 0.015),
    noteBn: 'খাবার লবণ; দিনে ৬০ গ্রামের বেশি নয় (বড় গরু); পানি সবসময় রাখুন',
    fill: { composition: { dmPercent: 99, cpPercent: 0, tdnPercent: 0, ndfPercent: 0, adfPercent: 0, caPercent: 0, pPercent: 0, meValueMjPerKg: 0 }, evidence: 'PROXY', sourceNote: 'সোডিয়াম ক্লোরাইড — পুষ্টি-উপাদান নেই; শুধু সোডিয়াম-ক্লোরিন সরবরাহ' },
  },
];

/** Builds the profile that is saved for one draft; `existing` (an admin's earlier edit) always wins field by field. */
export function buildDraftProfile(d: Draft, existing?: IngredientProfile): IngredientProfile {
  const out: IngredientProfile = { code: d.code, ...(existing ?? {}) };
  if (!existing?.limits) out.limits = d.limits;
  if (!existing?.noteBn) out.noteBn = d.noteBn;
  if (d.fill && !existing?.composition) {
    out.composition = d.fill.composition;
    out.evidence = d.fill.evidence;
    out.sourceNote = d.fill.sourceNote;
  }
  return out;
}
