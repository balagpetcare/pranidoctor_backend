/** Pure helpers for deworming products: eligibility and the withdrawal mapping used by the safety checks. */
import type { DateKey } from '../vaccination/flock-age.rules.js';
import type { ProductWithdrawal, WithdrawalValue } from './deworming.safety.js';

export interface DewormProductRow {
  verification: 'UNVERIFIED' | 'VERIFIED' | 'WITHDRAWN';
  isActive: boolean;
  registrationExpiryKey: DateKey | null;
  targetCodes: string[];
  groupCodes: string[];
  meatDays: number | null;
  meatProhibited: boolean;
  milkHours: number | null;
  milkProhibited: boolean;
  eggDays: number | null;
  eggProhibited: boolean;
}

export type ProductEligibility = 'OK' | 'NOT_VERIFIED' | 'INACTIVE' | 'REGISTRATION_EXPIRED' | 'TARGET_MISMATCH' | 'GROUP_MISMATCH';

/** A product may be offered/attached only when verified, active, in-date and registered for this target + group. */
export function productEligibility(p: DewormProductRow, ctx: { targetCode: string; groupCode: string | null; todayKey: DateKey }): ProductEligibility {
  if (p.verification !== 'VERIFIED') return 'NOT_VERIFIED';
  if (!p.isActive) return 'INACTIVE';
  if (!p.registrationExpiryKey || p.registrationExpiryKey < ctx.todayKey) return 'REGISTRATION_EXPIRED';
  if (!p.targetCodes.includes(ctx.targetCode)) return 'TARGET_MISMATCH';
  if (!ctx.groupCode || !p.groupCodes.includes(ctx.groupCode)) return 'GROUP_MISMATCH';
  return 'OK';
}

export const PRODUCT_ELIGIBILITY_BN: Record<Exclude<ProductEligibility, 'OK'>, string> = {
  NOT_VERIFIED: 'প্রোডাক্টটি এখনো যাচাই হয়নি।',
  INACTIVE: 'প্রোডাক্টটি নিষ্ক্রিয়।',
  REGISTRATION_EXPIRED: 'প্রোডাক্টের নিবন্ধনের মেয়াদ শেষ।',
  TARGET_MISMATCH: 'এই কৃমির ধরনের জন্য প্রোডাক্টটি নিবন্ধিত নয়।',
  GROUP_MISMATCH: 'এই গ্রুপের জন্য প্রোডাক্টটি নিবন্ধিত নয়।',
};

const val = (n: number | null, prohibited: boolean): WithdrawalValue => (prohibited ? 'PROHIBITED' : n);

/** null days stay null (unknown) — never coerced to 0. A prohibited flag wins over a number. */
export function toProductWithdrawal(p: Pick<DewormProductRow, 'meatDays' | 'meatProhibited' | 'milkHours' | 'milkProhibited' | 'eggDays' | 'eggProhibited'>): ProductWithdrawal {
  return { meatDays: val(p.meatDays, p.meatProhibited), milkHours: val(p.milkHours, p.milkProhibited), eggDays: val(p.eggDays, p.eggProhibited) };
}

export function validateWithdrawalInput(p: Pick<DewormProductRow, 'meatDays' | 'milkHours' | 'eggDays'>): string | null {
  for (const n of [p.meatDays, p.milkHours, p.eggDays]) {
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 3650)) return 'অপেক্ষার সময় (withdrawal) ০ বা তার বেশি পূর্ণসংখ্যা হতে হবে।';
  }
  return null;
}

// ── catalog vocab ────────────────────────────────────────────────────────────

export const USE_CATEGORIES = ['CATTLE_BUFFALO', 'GOAT_SHEEP', 'POULTRY', 'DOG_CAT', 'HORSE', 'OTHER'] as const;
export const PARASITE_CLASSES = ['NEMATODE', 'CESTODE', 'TREMATODE', 'ECTO'] as const;
export const PACK_TYPES = ['VIAL', 'BOTTLE', 'PACK', 'SACHET', 'BLISTER', 'BOX', 'UNIT', 'TUBE', 'JAR', 'OTHER'] as const;
export const PACK_UNITS = ['ML', 'L', 'G', 'KG', 'BOLUS', 'TABLET', 'SACHET', 'DOSE', 'PIECE'] as const;
export const PRICE_KINDS = ['MRP', 'TRADE'] as const;
export const DOSAGE_FORMS = ['BOLUS', 'TABLET', 'POWDER', 'SUSPENSION', 'SOLUTION', 'SYRUP', 'INJECTION', 'POUR_ON', 'PASTE', 'GEL', 'OTHER'] as const;
export const REPRO_POLICY_VALUES = ['ALLOWED', 'DEFER', 'CONTRAINDICATED', 'UNKNOWN'] as const;

const has = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === 'string' && (list as readonly string[]).includes(v);
export const isPackType = (v: unknown) => has(PACK_TYPES, v);
export const isPackUnit = (v: unknown) => has(PACK_UNITS, v);
export const isPriceKind = (v: unknown) => has(PRICE_KINDS, v);
export const isDosageForm = (v: unknown) => has(DOSAGE_FORMS, v);

export function validateVocab(i: { useCategories?: string[]; parasiteClasses?: string[]; dosageForm?: string | null; pregnancyPolicy?: string; lactationPolicy?: string }): string | null {
  if (i.useCategories?.some((c) => !has(USE_CATEGORIES, c))) return 'ব্যবহারের ধরন (প্রজাতি-শ্রেণি) সঠিক নয়।';
  if (i.parasiteClasses?.some((c) => !has(PARASITE_CLASSES, c))) return 'পরজীবীর শ্রেণি সঠিক নয়।';
  if (i.dosageForm && !isDosageForm(i.dosageForm)) return 'ডোজ ফর্ম সঠিক নয়।';
  if ((i.pregnancyPolicy && !has(REPRO_POLICY_VALUES, i.pregnancyPolicy)) || (i.lactationPolicy && !has(REPRO_POLICY_VALUES, i.lactationPolicy))) return 'গর্ভাবস্থা/দুগ্ধবতী নীতির মান সঠিক নয়।';
  return null;
}

// ── packs & prices ───────────────────────────────────────────────────────────

export interface PackInput {
  packType: string;
  quantity: number;
  unit: string;
  packLabel?: string | null;
}

export function validatePack(p: PackInput): string | null {
  if (!isPackType(p.packType)) return 'প্যাকের ধরন সঠিক নয়।';
  if (!isPackUnit(p.unit)) return 'প্যাকের একক সঠিক নয়।';
  if (!Number.isFinite(p.quantity) || p.quantity <= 0 || p.quantity > 1_000_000) return 'প্যাকের পরিমাণ ০-এর বেশি হতে হবে।';
  return null;
}

export const MAX_PRICE_BDT = 10_000_000;
export function validatePriceAmount(amount: number): string | null {
  return !Number.isFinite(amount) || amount <= 0 || amount > MAX_PRICE_BDT ? 'দাম ০-এর বেশি ও যুক্তিসঙ্গত হতে হবে।' : null;
}

export interface PriceRow {
  priceKind: string;
  amountBdt: number;
  effectiveFromKey: DateKey;
}

/** The price in force on `todayKey`: latest effectiveFrom <= today for the kind. Future-dated prices are ignored. */
export function currentPrice(prices: PriceRow[], todayKey: DateKey, kind: string = 'MRP'): PriceRow | null {
  let best: PriceRow | null = null;
  for (const p of prices) {
    if (p.priceKind !== kind || p.effectiveFromKey > todayKey) continue;
    if (!best || p.effectiveFromKey > best.effectiveFromKey) best = p;
  }
  return best;
}

// ── bulk price CSV ───────────────────────────────────────────────────────────

export interface BulkPriceRow {
  line: number;
  productCode: string;
  packType: string;
  quantity: number;
  unit: string;
  amountBdt: number;
  effectiveFromKey: DateKey;
  priceKind: string;
  source: string | null;
}
export interface BulkPriceParse {
  rows: BulkPriceRow[];
  errors: Array<{ line: number; message: string }>;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string;
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const HEAD = ['productcode', 'packtype', 'quantity', 'unit', 'amountbdt', 'effectivefrom'];
export const BULK_MAX_ROWS = 2000;

/** Header: productCode,packType,quantity,unit,amountBdt,effectiveFrom[,priceKind][,source]. Never throws. */
export function parseBulkPriceCsv(text: string): BulkPriceParse {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((l, i) => ({ l, n: i + 1 })).filter((x) => x.l.trim() !== '');
  const errors: BulkPriceParse['errors'] = [];
  if (lines.length === 0) return { rows: [], errors: [{ line: 1, message: 'ফাইল ফাঁকা।' }] };
  const head = splitCsvLine((lines[0] as { l: string }).l).map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
  const idx = (name: string) => head.indexOf(name);
  if (HEAD.some((h) => idx(h) < 0)) return { rows: [], errors: [{ line: (lines[0] as { n: number }).n, message: 'হেডার সঠিক নয়। প্রয়োজন: productCode, packType, quantity, unit, amountBdt, effectiveFrom (ঐচ্ছিক: priceKind, source)।' }] };
  if (lines.length - 1 > BULK_MAX_ROWS) return { rows: [], errors: [{ line: 1, message: `একবারে সর্বোচ্চ ${BULK_MAX_ROWS} সারি।` }] };
  const rows: BulkPriceRow[] = [];
  for (const { l, n } of lines.slice(1)) {
    const c = splitCsvLine(l);
    const get = (k: string) => c[idx(k)] ?? '';
    const quantity = Number(get('quantity'));
    const amountBdt = Number(get('amountbdt'));
    const eff = get('effectivefrom');
    const kind = (idx('pricekind') >= 0 ? get('pricekind') : '') || 'MRP';
    const packType = get('packtype').toUpperCase();
    const unit = get('unit').toUpperCase();
    const bad =
      (!get('productcode') && 'productCode ফাঁকা') ||
      validatePack({ packType, quantity, unit }) ||
      validatePriceAmount(amountBdt) ||
      (!/^\d{4}-\d{2}-\d{2}$/.test(eff) && 'effectiveFrom তারিখ YYYY-MM-DD হতে হবে') ||
      (!isPriceKind(kind.toUpperCase()) && 'priceKind MRP বা TRADE হতে হবে');
    if (bad) { errors.push({ line: n, message: String(bad) }); continue; }
    rows.push({ line: n, productCode: get('productcode'), packType, quantity, unit, amountBdt, effectiveFromKey: eff as DateKey, priceKind: kind.toUpperCase(), source: (idx('source') >= 0 ? get('source') : '') || null });
  }
  return { rows, errors };
}

export type BulkAction = 'ADD_PRICE' | 'UNCHANGED' | 'NEW_PACK_AND_PRICE' | 'UNKNOWN_PRODUCT' | 'PRICE_EXISTS_DIFFERENT';

/** `existing` = prices already on file for that pack+kind (null when the pack does not exist). */
export function classifyBulkRow(productFound: boolean, packExists: boolean, existing: PriceRow[], row: Pick<BulkPriceRow, 'amountBdt' | 'effectiveFromKey' | 'priceKind'>): BulkAction {
  if (!productFound) return 'UNKNOWN_PRODUCT';
  if (!packExists) return 'NEW_PACK_AND_PRICE';
  const sameDay = existing.find((p) => p.priceKind === row.priceKind && p.effectiveFromKey === row.effectiveFromKey);
  if (sameDay) return sameDay.amountBdt === row.amountBdt ? 'UNCHANGED' : 'PRICE_EXISTS_DIFFERENT';
  const latest = [...existing].filter((p) => p.priceKind === row.priceKind).sort((a, b) => (a.effectiveFromKey < b.effectiveFromKey ? 1 : -1))[0];
  return latest && latest.amountBdt === row.amountBdt && latest.effectiveFromKey <= row.effectiveFromKey ? 'UNCHANGED' : 'ADD_PRICE';
}

// ── pregnancy stages ─────────────────────────────────────────────────────────

export type ReproPolicy = 'ALLOWED' | 'DEFER' | 'CONTRAINDICATED' | 'UNKNOWN';
export type PregnancyStage = 'EARLY' | 'MID' | 'LATE' | 'UNKNOWN';
export interface StagePolicies { early: ReproPolicy; mid: ReproPolicy; late: ReproPolicy }

const anySet = (s: StagePolicies) => s.early !== 'UNKNOWN' || s.mid !== 'UNKNOWN' || s.late !== 'UNKNOWN';

/** Strictest reading, used when the stage is not known: all ALLOWED => ALLOWED; any CONTRAINDICATED => CONTRAINDICATED; any UNKNOWN => UNKNOWN; else DEFER. */
export function combineStagePolicies(s: StagePolicies): ReproPolicy {
  const all = [s.early, s.mid, s.late];
  if (all.every((x) => x === 'ALLOWED')) return 'ALLOWED';
  if (all.includes('CONTRAINDICATED')) return 'CONTRAINDICATED';
  if (all.includes('UNKNOWN')) return 'UNKNOWN';
  return 'DEFER';
}

/**
 * Pregnancy policy that applies to one animal. Stage known and that stage decided => that stage's policy.
 * Otherwise the strict combination. No stage policy filled in at all => the single overall policy (older products).
 */
export function policyForStage(stage: PregnancyStage, s: StagePolicies, overall: ReproPolicy): ReproPolicy {
  if (!anySet(s)) return overall;
  if (stage !== 'UNKNOWN') {
    const own = stage === 'EARLY' ? s.early : stage === 'MID' ? s.mid : s.late;
    if (own !== 'UNKNOWN') return own;
  }
  return combineStagePolicies(s);
}

export interface StageProfile { earlyUntilDay: number; lateFromDay: number }
/** Stage from days pregnant. Needs a VERIFIED profile and a plausible day count; otherwise UNKNOWN (never guessed). */
export function pregnancyStageOf(daysPregnant: number | null, profile: StageProfile | null): PregnancyStage {
  if (profile === null || daysPregnant === null || !Number.isFinite(daysPregnant) || daysPregnant < 0) return 'UNKNOWN';
  if (daysPregnant <= profile.earlyUntilDay) return 'EARLY';
  if (daysPregnant >= profile.lateFromDay) return 'LATE';
  return 'MID';
}

export function validateStageProfile(p: { gestationDays: number; earlyUntilDay: number; lateFromDay: number }): string | null {
  if (!Number.isInteger(p.gestationDays) || p.gestationDays < 20 || p.gestationDays > 400) return 'গর্ভকাল ২০–৪০০ দিনের মধ্যে হতে হবে।';
  if (!Number.isInteger(p.earlyUntilDay) || !Number.isInteger(p.lateFromDay)) return 'ভাগের দিনসংখ্যা পূর্ণসংখ্যা হতে হবে।';
  if (!(p.earlyUntilDay > 0 && p.earlyUntilDay < p.lateFromDay && p.lateFromDay < p.gestationDays)) return 'ক্রম হতে হবে: শুরুর ভাগ < শেষ ভাগের শুরু < মোট গর্ভকাল।';
  return null;
}

// ── suggested policy from the formulary sentence (a hint for the reviewer, never applied automatically) ──

export interface ReproSuggestion { pregnancy: StagePolicies; lactation: ReproPolicy; hintsBn: string[] }
const UNSET: StagePolicies = { early: 'UNKNOWN', mid: 'UNKNOWN', late: 'UNKNOWN' };

/**
 * Reads the drug-level NVF sentence and proposes policies. Conservative: "no harm shown / no evidence of teratogenicity"
 * proposes nothing; only explicit "may be used/safe" proposes ALLOWED. The label always decides — the reviewer confirms.
 */
export function suggestReproFromNote(note: string | null | undefined): ReproSuggestion {
  const raw = note ?? '';
  const line = /গর্ভাবস্থা\/দুগ্ধকাল:\s*([^\n]*)/.exec(raw);
  const t = (line ? (line[1] ?? '') : raw).replace(/\s+/g, ' ');
  const out: ReproSuggestion = { pregnancy: { ...UNSET }, lactation: 'UNKNOWN', hintsBn: [] };
  const has = (re: RegExp) => re.test(t);

  if (has(/ভ্রূণবিষাক্ত|টেরাটোজেনিক প্রভাব (পাওয়া|থাকতে|লক্ষ্য)/) && !has(/প্রমাণ নেই|প্রভাব নেই/)) {
    out.pregnancy = { early: 'CONTRAINDICATED', mid: 'CONTRAINDICATED', late: 'CONTRAINDICATED' };
    out.hintsBn.push('উৎসে ভ্রূণবিষাক্ততার কথা আছে — সব ভাগে নিষিদ্ধ প্রস্তাব।');
  } else {
    if (has(/প্রথম ৩ মাসে প্রয়োগ করবেন না|প্রথম তিন মাসে/)) { out.pregnancy.early = 'CONTRAINDICATED'; out.hintsBn.push('প্রথম ৩ মাসে নিষিদ্ধ — প্রথম ভাগ নিষিদ্ধ প্রস্তাব।'); }
    if (has(/তৃতীয় ত্রৈমাসিকে ব্যবহার করবেন না/)) { out.pregnancy.late = 'CONTRAINDICATED'; out.hintsBn.push('তৃতীয় ত্রৈমাসিকে নিষিদ্ধ — শেষ ভাগ নিষিদ্ধ প্রস্তাব।'); }
    if (has(/অগ্রসর গর্ভাবস্থার[^;]*সতর্কতা/)) { out.hintsBn.push('অগ্রসর গর্ভাবস্থায় সতর্কতা — শেষ ভাগ লেবেল দেখে ঠিক করুন।'); }
    if (has(/ঝুঁকি-সুবিধা/)) out.hintsBn.push('ঝুঁকি-সুবিধা বিবেচনার কথা আছে — ডাক্তারের সিদ্ধান্ত, স্বয়ংক্রিয় প্রস্তাব নেই।');
    const explicitOk = has(/গর্ভাবস্থা ও দুগ্ধকালে ব্যবহার (নিরাপদ|করা যেতে পারে)|গর্ভবতী প্রাণীতে ব্যবহার করা যেতে পারে|ক্ষতিকর প্রভাব নেই|নির্ধারিত মাত্রায় নিরাপদ|ভ্রূণ বা টেরাটোজেনিক প্রভাব নেই/);
    const anyStage = out.pregnancy.early !== 'UNKNOWN' || out.pregnancy.late !== 'UNKNOWN';
    if (explicitOk && !anyStage) {
      out.pregnancy = { early: 'ALLOWED', mid: 'ALLOWED', late: 'ALLOWED' };
      out.hintsBn.push('উৎসে নিরাপদ/ক্ষতিকর প্রভাব নেই বলা আছে — সব ভাগে অনুমোদিত প্রস্তাব (লেবেলে নিশ্চিত করুন)।');
    } else if (explicitOk && anyStage) {
      if (out.pregnancy.mid === 'UNKNOWN') out.pregnancy.mid = 'ALLOWED';
    }
    if (!anyStage && !explicitOk && has(/প্রমাণ নেই/)) out.hintsBn.push('“প্রমাণ নেই” মানে নিরাপদ নয় — কোনো প্রস্তাব দেওয়া হয়নি।');
  }

  if (has(/দুগ্ধকালে এড়ান|দুধে যায়|দুধ উৎপাদনকারী প্রাণীতে ব্যবহার করবেন না/)) { out.lactation = 'CONTRAINDICATED'; out.hintsBn.push('দুগ্ধকালে নিষিদ্ধ/এড়ানোর কথা আছে — দুগ্ধকাল নিষিদ্ধ প্রস্তাব।'); }
  else if (has(/গর্ভাবস্থা ও দুগ্ধকালে ব্যবহার (নিরাপদ|করা যেতে পারে)/)) { out.lactation = 'ALLOWED'; out.hintsBn.push('দুগ্ধকালেও ব্যবহারযোগ্য বলা আছে — দুগ্ধকাল অনুমোদিত প্রস্তাব।'); }
  return out;
}
