/**
 * Dose by body weight — PURE rules, no I/O, no clock. Cheap enough to run per request (microseconds), so it scales
 * with the number of animals: nothing here reads the database or loops over more than a handful of numbers.
 *
 * The numbers come ONLY from a vet-verified `DoseSpec` stored on the product (label values). This file never invents one.
 * Anything it cannot compute safely returns `{ ok: false, reason }` and the app shows the label text + "ডাক্তারের পরামর্শ নিন".
 *
 * Rounding (owner decision 2026-11-15): tablets/boluses come out as whole or half units only (1, 1½, 2 …).
 * The rounded dose must stay within ±10% of the exact dose, otherwise no number is shown.
 */

export type DoseBasis = 'PER_KG' | 'FIXED' | 'WEIGHT_BANDS';
/** WHOLE_HALF: bolus/tablet/capsule (step 0.5). WHOLE: sachet/vial (step 1). VOLUME: ml (step 0.1). */
export type DoseUnitKind = 'WHOLE_HALF' | 'WHOLE' | 'VOLUME';

export interface DoseIngredient {
  name: string;
  /** Label dose, mg per kg of body weight. */
  mgPerKg: number;
  /** Strength of ONE unit (mg per bolus/tablet, mg per ml). */
  mgPerUnit: number;
}

export interface DoseBand {
  fromKg: number;
  /** null = no upper limit. */
  toKg: number | null;
  units: number;
}

export interface DoseSpec {
  basis: DoseBasis;
  unitKind: DoseUnitKind;
  /** e.g. "বোলাস", "ট্যাবলেট", "মি.লি." */
  unitLabelBn: string;
  /** PER_KG, mg-based: one entry per active ingredient (combination products have several). */
  ingredients?: DoseIngredient[];
  /** PER_KG, direct: units per kg (e.g. 0.1 ml/kg for "1 ml per 10 kg"). Used when `ingredients` is empty. */
  unitsPerKg?: number;
  /** FIXED: units per animal regardless of weight. */
  fixedUnits?: number;
  /** WEIGHT_BANDS: the label's own table. */
  bands?: DoseBand[];
  /** WEIGHT_BANDS only: above the last band, units = weight x this (the label's own "1 bolus per N kg" rule), rounded like PER_KG. Omitted = no number above the table. */
  extendUnitsPerKg?: number;
  /** Never exceed this many units per animal (label). Over -> no number, ask the doctor. */
  maxUnits?: number;
  /** Label weight limits; outside -> no number. */
  minWeightKg?: number;
  maxWeightKg?: number;
  /** Allowed UNDER-dose against the exact dose. Default 0.10. */
  tolerance?: number;
  /** Allowed OVER-dose against the exact dose (default = tolerance). Set higher only where the label itself allows a dose range (e.g. albendazole 7.5-10 mg/kg). */
  toleranceOver?: number;
}

export const DEFAULT_TOLERANCE = 0.1;
export const MAX_REASONABLE_WEIGHT_KG = 2000;

export type DoseFailure =
  | 'NO_WEIGHT'
  | 'WEIGHT_INVALID'
  | 'WEIGHT_OUT_OF_RANGE'
  | 'SPEC_INVALID'
  | 'BELOW_MIN_UNIT'
  | 'ROUNDING_TOO_FAR'
  | 'INGREDIENT_MISMATCH'
  | 'OVER_MAX';

export interface DoseOk {
  ok: true;
  /** The amount to give, already on the grid (0.5 steps for WHOLE_HALF). */
  units: number;
  /** Exact (unrounded) amount, for the audit trail. */
  exactUnits: number;
  unitKind: DoseUnitKind;
  unitLabelBn: string;
  /** "১½ বোলাস" */
  amountBn: string;
  /** "২৮০ কেজি × ১২ মি.গ্রা./কেজি ÷ ৯০০ মি.গ্রা." — lets the owner / vet check the number. */
  basisBn: string;
  weightKg: number;
}

export interface DoseNone {
  ok: false;
  reason: DoseFailure;
  messageBn: string;
}

export type DoseResult = DoseOk | DoseNone;

const MSG: Record<DoseFailure, string> = {
  NO_WEIGHT: 'ওজন জানা নেই — আগে ওজন দিন।',
  WEIGHT_INVALID: 'ওজনের মান সঠিক নয়।',
  WEIGHT_OUT_OF_RANGE: 'এই ওষুধের লেবেলের ওজন-সীমার বাইরে — ডাক্তারের পরামর্শ নিন।',
  SPEC_INVALID: 'এই ওষুধের ডোজ এখনো যাচাই হয়নি — প্যাকেটের লেবেল দেখুন বা ডাক্তারের পরামর্শ নিন।',
  BELOW_MIN_UNIT: 'হিসাবে আধা ইউনিটের কম আসছে — ডাক্তারের পরামর্শ নিন।',
  ROUNDING_TOO_FAR: 'পূর্ণ বা অর্ধেক ইউনিটে মেলানো যাচ্ছে না — ডাক্তারের পরামর্শ নিন।',
  INGREDIENT_MISMATCH: 'সব উপাদানের ডোজ একসাথে মেলানো যাচ্ছে না — ডাক্তারের পরামর্শ নিন।',
  OVER_MAX: 'হিসাব লেবেলের সর্বোচ্চ সীমা ছাড়াচ্ছে — ডাক্তারের পরামর্শ নিন।',
};

const none = (reason: DoseFailure): DoseNone => ({ ok: false, reason, messageBn: MSG[reason] });

const stepOf = (k: DoseUnitKind): number => (k === 'WHOLE_HALF' ? 0.5 : k === 'WHOLE' ? 1 : 0.1);
const isPos = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** Avoids 0.1+0.2-style noise: snaps to the step grid with integer arithmetic on a x1000 scale. */
const snap = (n: number): number => Math.round(n * 1000) / 1000;

/** Nearest grid point; exact ties go DOWN (safer than overdosing). */
export function roundToGrid(exact: number, kind: DoseUnitKind): number {
  const step = stepOf(kind);
  const q = exact / step;
  const lo = Math.floor(q + 1e-9);
  const frac = q - lo;
  const idx = frac > 0.5 + 1e-9 ? lo + 1 : lo;
  return snap(idx * step);
}

const floorToGrid = (x: number, k: DoseUnitKind): number => snap(Math.floor(x / stepOf(k) + 1e-9) * stepOf(k));
const ceilToGrid = (x: number, k: DoseUnitKind): number => snap(Math.ceil(x / stepOf(k) - 1e-9) * stepOf(k));

/** Grid amount for an exact dose: the nearest point that stays within the under/over allowances (ties go down). null = none fits. */
function pickUnits(exact: number, kind: DoseUnitKind, under: number, over: number): number | null {
  const lo = floorToGrid(exact, kind);
  const hi = ceilToGrid(exact, kind);
  const okLo = lo > 0 && (exact - lo) / exact <= under + 1e-9;
  const okHi = (hi - exact) / exact <= over + 1e-9;
  if (okLo && okHi) return exact - lo <= hi - exact + 1e-9 ? lo : hi;
  if (okLo) return lo;
  if (okHi) return hi;
  return null;
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
export const toBnDigits = (s: string): string => s.replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);

/** 1.5 -> "১½", 0.5 -> "½", 2 -> "২", VOLUME 2.5 -> "২.৫". */
export function formatUnits(units: number, kind: DoseUnitKind): string {
  if (kind === 'VOLUME') return toBnDigits(String(snap(units)));
  const whole = Math.floor(units + 1e-9);
  const half = units - whole > 0.25;
  if (whole === 0) return half ? '½' : '০';
  return toBnDigits(String(whole)) + (half ? '½' : '');
}

const fmtNum = (n: number): string => toBnDigits(String(snap(n)));

/** Problems a reviewer must fix before a dose spec can be saved/verified. Empty = valid. */
export function validateDoseSpec(spec: DoseSpec): string[] {
  const out: string[] = [];
  if (!['PER_KG', 'FIXED', 'WEIGHT_BANDS'].includes(spec.basis)) out.push('ডোজের ধরন বাছুন।');
  if (!['WHOLE_HALF', 'WHOLE', 'VOLUME'].includes(spec.unitKind)) out.push('ইউনিটের ধরন বাছুন।');
  if (!spec.unitLabelBn?.trim()) out.push('ইউনিটের নাম (যেমন বোলাস) লিখুন।');
  if (spec.tolerance !== undefined && !(spec.tolerance > 0 && spec.tolerance <= 0.2)) out.push('সহনশীলতা ০ থেকে ২০% এর মধ্যে হতে হবে।');
  if (spec.toleranceOver !== undefined && !(spec.toleranceOver > 0 && spec.toleranceOver <= 0.35)) out.push('অতিরিক্ত ডোজের সীমা ০ থেকে ৩৫% এর মধ্যে হতে হবে।');
  if (spec.extendUnitsPerKg !== undefined && (!isPos(spec.extendUnitsPerKg) || spec.basis !== 'WEIGHT_BANDS')) out.push('টেবিলের বাইরের ওজনের হিসাব শুধু ওজন-ব্যান্ডে এবং ধনাত্মক হতে হবে।');
  if (spec.maxUnits !== undefined && !isPos(spec.maxUnits)) out.push('সর্বোচ্চ ইউনিট সঠিক নয়।');
  if (spec.minWeightKg !== undefined && !isPos(spec.minWeightKg)) out.push('সর্বনিম্ন ওজন সঠিক নয়।');
  if (spec.maxWeightKg !== undefined && !isPos(spec.maxWeightKg)) out.push('সর্বোচ্চ ওজন সঠিক নয়।');
  if (spec.minWeightKg !== undefined && spec.maxWeightKg !== undefined && spec.minWeightKg > spec.maxWeightKg) out.push('সর্বনিম্ন ওজন সর্বোচ্চের বেশি হতে পারে না।');

  if (spec.basis === 'PER_KG') {
    const ing = spec.ingredients ?? [];
    if (ing.length === 0 && !isPos(spec.unitsPerKg)) out.push('প্রতি কেজির ডোজ (উপাদানসহ বা সরাসরি ইউনিট/কেজি) দিন।');
    if (ing.length > 0 && isPos(spec.unitsPerKg)) out.push('উপাদান ও সরাসরি ইউনিট/কেজি একসাথে দেওয়া যাবে না।');
    for (const i of ing) {
      if (!i.name?.trim()) out.push('উপাদানের নাম দিন।');
      if (!isPos(i.mgPerKg)) out.push(`${i.name || 'উপাদান'}: মি.গ্রা./কেজি সঠিক নয়।`);
      if (!isPos(i.mgPerUnit)) out.push(`${i.name || 'উপাদান'}: প্রতি ইউনিটের শক্তি সঠিক নয়।`);
    }
  } else if (spec.basis === 'FIXED') {
    if (!isPos(spec.fixedUnits)) out.push('নির্দিষ্ট ইউনিট সংখ্যা দিন।');
  } else if (spec.basis === 'WEIGHT_BANDS') {
    const b = [...(spec.bands ?? [])].sort((x, y) => x.fromKg - y.fromKg);
    if (b.length === 0) out.push('অন্তত একটি ওজন-ব্যান্ড দিন।');
    for (let i = 0; i < b.length; i++) {
      const cur = b[i]!;
      if (!(cur.fromKg >= 0) || !isPos(cur.units)) out.push('ব্যান্ডের ওজন বা ইউনিট সঠিক নয়।');
      if (cur.toKg !== null && cur.toKg <= cur.fromKg) out.push('ব্যান্ডের শেষ ওজন শুরুর চেয়ে বেশি হতে হবে।');
      const next = b[i + 1];
      if (next && (cur.toKg === null || cur.toKg > next.fromKg)) out.push('ওজন-ব্যান্ড একটার সাথে আরেকটা মিলে গেছে।');
    }
  }
  if ((spec.unitKind === 'WHOLE_HALF' || spec.unitKind === 'WHOLE') && spec.basis === 'FIXED' && isPos(spec.fixedUnits)) {
    const step = stepOf(spec.unitKind);
    if (Math.abs(spec.fixedUnits / step - Math.round(spec.fixedUnits / step)) > 1e-9) out.push('এই ইউনিটে ভগ্নাংশ চলবে না (পূর্ণ বা অর্ধেক)।');
  }
  if (spec.basis === 'WEIGHT_BANDS' && (spec.unitKind === 'WHOLE_HALF' || spec.unitKind === 'WHOLE')) {
    const step = stepOf(spec.unitKind);
    for (const x of spec.bands ?? []) if (Math.abs(x.units / step - Math.round(x.units / step)) > 1e-9) out.push('ব্যান্ডের ইউনিটে ভগ্নাংশ চলবে না (পূর্ণ বা অর্ধেক)।');
  }
  return out;
}

/** The one entry point. `weightKg` null/undefined = unknown. */
export function computeDose(spec: DoseSpec | null | undefined, weightKg: number | null | undefined): DoseResult {
  if (!spec || validateDoseSpec(spec).length > 0) return none('SPEC_INVALID');
  if (weightKg === null || weightKg === undefined) return none('NO_WEIGHT');
  if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > MAX_REASONABLE_WEIGHT_KG) return none('WEIGHT_INVALID');
  if ((spec.minWeightKg !== undefined && weightKg < spec.minWeightKg) || (spec.maxWeightKg !== undefined && weightKg > spec.maxWeightKg)) return none('WEIGHT_OUT_OF_RANGE');

  const tol = spec.tolerance ?? DEFAULT_TOLERANCE;
  const over = spec.toleranceOver ?? tol;
  const kind = spec.unitKind;
  const label = spec.unitLabelBn;
  const w = fmtNum(weightKg);
  const done = (units: number, exact: number, basisBn: string): DoseResult => {
    if (spec.maxUnits !== undefined && units > spec.maxUnits + 1e-9) return none('OVER_MAX');
    return { ok: true, units, exactUnits: snap(exact), unitKind: kind, unitLabelBn: label, amountBn: `${formatUnits(units, kind)} ${label}`, basisBn, weightKg };
  };
  const minUnit = stepOf(kind) === 0.1 ? 0.1 : stepOf(kind);

  if (spec.basis === 'FIXED') return done(spec.fixedUnits!, spec.fixedUnits!, 'প্রাণীপ্রতি নির্দিষ্ট ডোজ (ওজন নির্বিশেষে)');

  if (spec.basis === 'WEIGHT_BANDS') {
    const band = [...(spec.bands ?? [])].sort((a, b) => a.fromKg - b.fromKg).find((x) => weightKg >= x.fromKg && (x.toKg === null || weightKg < x.toKg));
    if (!band) {
      const sorted = [...(spec.bands ?? [])].sort((a, b) => a.fromKg - b.fromKg);
      const last = sorted[sorted.length - 1]!;
      if (spec.extendUnitsPerKg !== undefined && last.toKg !== null && weightKg >= last.toKg) {
        const exact = weightKg * spec.extendUnitsPerKg;
        if (roundToGrid(exact, kind) < minUnit) return none('BELOW_MIN_UNIT');
        const units = pickUnits(exact, kind, tol, over);
        if (units === null || units < minUnit) return none('ROUNDING_TOO_FAR');
        return done(units, exact, `${w} কেজি ÷ ${fmtNum(snap(1 / spec.extendUnitsPerKg))} কেজি প্রতি ${label} (লেবেলের নিয়ম, তালিকার ওপরের ওজন)`);
      }
      return none('WEIGHT_OUT_OF_RANGE');
    }
    return done(band.units, band.units, `লেবেলের ওজন-তালিকা: ${fmtNum(band.fromKg)}${band.toKg === null ? '+' : '–' + fmtNum(band.toKg)} কেজি`);
  }

  // PER_KG
  const ing = spec.ingredients ?? [];
  if (ing.length === 0) {
    const exact = weightKg * spec.unitsPerKg!;
    if (roundToGrid(exact, kind) < minUnit) return none('BELOW_MIN_UNIT');
    const units = pickUnits(exact, kind, tol, over);
    if (units === null || units < minUnit) return none('ROUNDING_TOO_FAR');
    return done(units, exact, `${w} কেজি × ${fmtNum(spec.unitsPerKg!)} ${label}/কেজি`);
  }

  const raws = ing.map((i) => (weightKg * i.mgPerKg) / i.mgPerUnit);
  const maxRaw = Math.max(...raws);
  const minRaw = Math.min(...raws);
  const mean = raws.reduce((a, b) => a + b, 0) / raws.length;
  const fits = (u: number): boolean => u >= minUnit && ing.every((i) => { const d = ((u * i.mgPerUnit) / weightKg - i.mgPerKg) / i.mgPerKg; return d >= -tol - 1e-9 && d <= over + 1e-9; });
  // Candidates on the grid around the ingredients' needs; pick the closest to the mean that keeps EVERY ingredient within tolerance.
  const cands = [...new Set([floorToGrid(minRaw, kind), ceilToGrid(minRaw, kind), floorToGrid(maxRaw, kind), ceilToGrid(maxRaw, kind), roundToGrid(mean, kind)])]
    .filter((u) => u >= minUnit)
    .sort((a, b) => Math.abs(a - mean) - Math.abs(b - mean) || a - b);
  const best = cands.find(fits);
  if (best === undefined) {
    if (roundToGrid(maxRaw, kind) < minUnit) return none('BELOW_MIN_UNIT');
    return none(ing.length > 1 ? 'INGREDIENT_MISMATCH' : 'ROUNDING_TOO_FAR');
  }
  const basis = ing.map((i) => `${w} কেজি × ${fmtNum(i.mgPerKg)} মি.গ্রা./কেজি ÷ ${fmtNum(i.mgPerUnit)} মি.গ্রা.`).join(' | ');
  return done(best, mean, basis);
}

/** Batch helper for lists (e.g. the 3-5 brands on the dose page): one pass, no allocation beyond the result. */
export function computeDoses<T extends { doseSpec: DoseSpec | null }>(items: readonly T[], weightKg: number | null | undefined): Array<{ item: T; dose: DoseResult }> {
  return items.map((item) => ({ item, dose: computeDose(item.doseSpec, weightKg) }));
}

/** Reads a stored JSON value defensively. Anything malformed or invalid -> null (the app then shows the label text only). */
export function coerceDoseSpec(v: unknown): DoseSpec | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
  const spec: DoseSpec = {
    basis: o.basis as DoseBasis,
    unitKind: o.unitKind as DoseUnitKind,
    unitLabelBn: typeof o.unitLabelBn === 'string' ? o.unitLabelBn : '',
  };
  if (Array.isArray(o.ingredients)) {
    spec.ingredients = o.ingredients.map((x) => {
      const i = (x ?? {}) as Record<string, unknown>;
      return { name: typeof i.name === 'string' ? i.name : '', mgPerKg: num(i.mgPerKg) ?? 0, mgPerUnit: num(i.mgPerUnit) ?? 0 };
    });
  }
  const upk = num(o.unitsPerKg); if (upk !== undefined) spec.unitsPerKg = upk;
  const fu = num(o.fixedUnits); if (fu !== undefined) spec.fixedUnits = fu;
  if (Array.isArray(o.bands)) {
    spec.bands = o.bands.map((x) => {
      const b = (x ?? {}) as Record<string, unknown>;
      return { fromKg: num(b.fromKg) ?? -1, toKg: b.toKg === null || b.toKg === undefined ? null : (num(b.toKg) ?? -1), units: num(b.units) ?? 0 };
    });
  }
  const eu = num(o.extendUnitsPerKg); if (eu !== undefined) spec.extendUnitsPerKg = eu;
  const mu = num(o.maxUnits); if (mu !== undefined) spec.maxUnits = mu;
  const mn = num(o.minWeightKg); if (mn !== undefined) spec.minWeightKg = mn;
  const mx = num(o.maxWeightKg); if (mx !== undefined) spec.maxWeightKg = mx;
  const tl = num(o.tolerance); if (tl !== undefined) spec.tolerance = tl;
  const to = num(o.toleranceOver); if (to !== undefined) spec.toleranceOver = to;
  return validateDoseSpec(spec).length === 0 ? spec : null;
}

// ── per species / per target ────────────────────────────────────────────────
// One label usually carries several doses (cattle 7.5 mg/kg, sheep 5 mg/kg, liver fluke 10 mg/kg …), so a product stores a list of
// entries; the one that matches the animal's species family (and the dose's target, if the entry names targets) is used.

export interface DoseSpecEntry {
  /** CATTLE | SMALL_RUMINANT | POULTRY | PET | HORSE — at least one. */
  speciesFamilies: string[];
  /** Parasite targets this dose is for (e.g. liver fluke). Omitted = every target of the product. */
  targetCodes?: string[];
  spec: DoseSpec;
}

export const MAX_DOSE_ENTRIES = 12;

export function validateDoseEntries(entries: readonly DoseSpecEntry[]): string[] {
  const out: string[] = [];
  if (entries.length > MAX_DOSE_ENTRIES) out.push('ডোজের সারি অনেক বেশি।');
  entries.forEach((e, idx) => {
    if (!e.speciesFamilies || e.speciesFamilies.length === 0) out.push(`সারি ${idx + 1}: প্রজাতি বাছুন।`);
    for (const m of validateDoseSpec(e.spec)) out.push(`সারি ${idx + 1}: ${m}`);
  });
  // Two entries must never both match the same animal + target.
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i]!;
      const b = entries[j]!;
      const sharedFamily = (a.speciesFamilies ?? []).some((f) => (b.speciesFamilies ?? []).includes(f));
      if (!sharedFamily) continue;
      const aT = a.targetCodes?.length ? a.targetCodes : null;
      const bT = b.targetCodes?.length ? b.targetCodes : null;
      const overlap = aT === null || bT === null ? aT === bT || aT === null || bT === null : aT.some((t) => bT.includes(t));
      // "all targets" vs "specific targets" is allowed (specific wins); two of the same kind that overlap are ambiguous.
      if ((aT === null && bT === null) || (aT !== null && bT !== null && overlap)) out.push(`সারি ${i + 1} ও ${j + 1} একই প্রজাতি ও টার্গেটে মিলে গেছে।`);
    }
  }
  return out;
}

/** Most specific match: an entry that names the target beats one that covers all targets. null = none (show label text only). */
export function pickDoseSpec(entries: readonly DoseSpecEntry[] | null | undefined, speciesFamily: string | null | undefined, targetCode: string | null | undefined): DoseSpec | null {
  if (!entries || !speciesFamily) return null;
  let general: DoseSpec | null = null;
  for (const e of entries) {
    if (!e.speciesFamilies.includes(speciesFamily)) continue;
    if (e.targetCodes?.length) {
      if (targetCode && e.targetCodes.includes(targetCode)) return e.spec;
    } else if (general === null) general = e.spec;
  }
  return general;
}

/** Stored JSON -> entries. Malformed or invalid anywhere -> [] (the app shows the label text only). Never throws. */
export function coerceDoseEntries(v: unknown): DoseSpecEntry[] {
  if (!Array.isArray(v)) return [];
  const out: DoseSpecEntry[] = [];
  for (const x of v.slice(0, MAX_DOSE_ENTRIES)) {
    if (!x || typeof x !== 'object') return [];
    const o = x as Record<string, unknown>;
    const spec = coerceDoseSpec(o.spec);
    const fams = Array.isArray(o.speciesFamilies) ? o.speciesFamilies.filter((f): f is string => typeof f === 'string' && f.length > 0 && f.length <= 24) : [];
    if (!spec || fams.length === 0) return [];
    const targets = Array.isArray(o.targetCodes) ? o.targetCodes.filter((t): t is string => typeof t === 'string' && t.length > 0 && t.length <= 48) : [];
    out.push({ speciesFamilies: fams, ...(targets.length ? { targetCodes: targets } : {}), spec });
  }
  return validateDoseEntries(out).length === 0 ? out : [];
}
