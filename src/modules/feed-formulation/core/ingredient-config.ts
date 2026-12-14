/**
 * Admin-managed layer over the feed ingredient catalogue (pure functions, no DB).
 *
 *  - per-ingredient LIMITS the engine must obey (max / min share of ration DM, max / min kg per animal per day,
 *    max kg per 100 kg body weight; optionally different per feeding purpose),
 *  - manual NUTRITION overrides for catalogue items and brand-new items added by an admin,
 *  - ingredient class, on/off switch, evidence level and source note.
 *
 * Limits are converted into "% of this animal's ration DM" so the optimiser needs no new constraint type:
 * the LP already honours minPercentDm / maxPercentDm per ingredient.
 */
import type { FeedIngredientRecord } from './adapter.js';
import type { FeedingPurpose } from './requirement.js';
import { PURPOSES } from './requirement.js';
import type { FormulationIngredient, IngredientClass } from './types.js';

export type EvidenceLevel = 'VERIFIED' | 'PROXY' | 'ESTIMATE';
export type ProfileStatus = 'ACTIVE' | 'DISABLED';

export interface LimitSet {
  /** Share of the ration's dry matter, %. */
  maxPercentDm?: number;
  minPercentDm?: number;
  /** As-fed kg per animal per day. */
  maxKgPerDay?: number;
  minKgPerDay?: number;
  /** As-fed kg per 100 kg body weight per day. */
  maxKgPer100kgBw?: number;
}

export interface IngredientLimits extends LimitSet {
  /** Stricter / different limits for one feeding purpose; combined with the general ones (most restrictive wins). */
  byPurpose?: Partial<Record<FeedingPurpose, LimitSet>>;
}

export interface CompositionValues {
  dmPercent?: number;
  cpPercent?: number;
  tdnPercent?: number;
  ndfPercent?: number;
  adfPercent?: number;
  meValueMjPerKg?: number;
  caPercent?: number;
  pPercent?: number;
}

/** A configurable value band, e.g. calcium 38–40 % for feed-grade calcium carbonate; the supplier COA decides the real figure. */
export interface ValueRange { min: number; max: number }

export interface IngredientProfile {
  code: string;
  /** true = an item created by an admin (not in the seeded catalogue). */
  custom?: boolean;
  status?: ProfileStatus;
  nameBn?: string;
  nameEn?: string;
  klass?: IngredientClass;
  composition?: CompositionValues;
  evidence?: EvidenceLevel;
  /** Where the numbers come from (lab report, Feedipedia page, bag label...). Required with composition changes. */
  sourceNote?: string;
  limits?: IngredientLimits;
  /** Short caution shown to admins (e.g. "urea-treated: max 2 kg"). */
  noteBn?: string;
  /** Short display name (e.g. "Feed Calcium"). */
  shortName?: string;
  /** e.g. "CaCO3". Also used to catch a duplicate record of the same compound. */
  chemicalFormula?: string;
  /** Display category label (e.g. "Mineral Supplement"). The engine class stays `klass`. */
  categoryLabel?: string;
  primaryFunctionBn?: string;
  primaryFunction?: string;
  /** Other names; a new ingredient that shares one is a duplicate. */
  aliases?: string[];
  /**
   * AUTO (default): the engine may add it by itself (e.g. mineral gap-fill).
   * MANUAL: used only when the farmer / admin picks it — it never takes the place of another feed on its own.
   */
  selection?: 'AUTO' | 'MANUAL';
  /** Typical band per nutrient; `composition` holds the default inside it. Supplier COA / batch specs may differ within or around it. */
  compositionRange?: Partial<Record<keyof CompositionValues, ValueRange>>;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AuditEntry {
  at: string;
  actorId: string;
  code: string;
  action: 'CREATE' | 'UPDATE' | 'DISABLE' | 'ENABLE' | 'REVERT' | 'DELETE';
  reason: string;
  /** Short text summary of what changed. */
  change: string;
}

export interface IngredientConfig {
  version: 1;
  items: Record<string, IngredientProfile>;
  audit: AuditEntry[];
}

export const EMPTY_CONFIG: IngredientConfig = { version: 1, items: {}, audit: [] };
export const MAX_AUDIT_ENTRIES = 500;

export const INGREDIENT_CLASSES: IngredientClass[] = [
  'DRY_ROUGHAGE', 'GREEN_FODDER', 'SILAGE', 'ENERGY_CONCENTRATE', 'PROTEIN_CONCENTRATE', 'BYPRODUCT', 'COMPOUND_FEED', 'MINERAL', 'ADDITIVE',
];

export function normaliseConfig(raw: unknown): IngredientConfig {
  const o = (raw ?? {}) as Partial<IngredientConfig>;
  return {
    version: 1,
    items: o.items && typeof o.items === 'object' ? o.items : {},
    audit: Array.isArray(o.audit) ? o.audit : [],
  };
}

// ---------------------------------------------------------------- validation

const CODE_RE = /^[A-Z][A-Z0-9_-]{2,62}$/;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function validateLimitSet(prefix: string, l: LimitSet, p: string[]): void {
  const pct = (k: 'maxPercentDm' | 'minPercentDm'): void => {
    const v = l[k];
    if (v !== undefined && !(finite(v) && v >= 0 && v <= 100)) p.push(`${prefix}${k} must be between 0 and 100`);
  };
  const kg = (k: 'maxKgPerDay' | 'minKgPerDay'): void => {
    const v = l[k];
    if (v !== undefined && !(finite(v) && v >= 0 && v <= 100)) p.push(`${prefix}${k} must be between 0 and 100`);
  };
  pct('maxPercentDm');
  pct('minPercentDm');
  kg('maxKgPerDay');
  kg('minKgPerDay');
  if (l.maxKgPer100kgBw !== undefined && !(finite(l.maxKgPer100kgBw) && l.maxKgPer100kgBw >= 0 && l.maxKgPer100kgBw <= 20)) p.push(`${prefix}maxKgPer100kgBw must be between 0 and 20`);
  if (l.maxPercentDm !== undefined && l.minPercentDm !== undefined && l.minPercentDm > l.maxPercentDm) p.push(`${prefix}minPercentDm exceeds maxPercentDm`);
  if (l.maxKgPerDay !== undefined && l.minKgPerDay !== undefined && l.minKgPerDay > l.maxKgPerDay) p.push(`${prefix}minKgPerDay exceeds maxKgPerDay`);
}

export function validateComposition(c: CompositionValues, requireDm: boolean): string[] {
  const p: string[] = [];
  if (requireDm && !(finite(c.dmPercent) && c.dmPercent > 0 && c.dmPercent <= 100)) p.push('dmPercent is required and must be in (0, 100]');
  const range = (k: keyof CompositionValues, lo: number, hi: number): void => {
    const v = c[k];
    if (v !== undefined && !(finite(v) && v >= lo && v <= hi)) p.push(`${k} must be between ${lo} and ${hi}`);
  };
  range('dmPercent', 0.1, 100);
  range('cpPercent', 0, 100);
  range('tdnPercent', 0, 100);
  range('ndfPercent', 0, 100);
  range('adfPercent', 0, 100);
  range('meValueMjPerKg', 0, 20);
  range('caPercent', 0, 40);
  range('pPercent', 0, 20);
  if (finite(c.ndfPercent) && finite(c.adfPercent) && c.adfPercent > c.ndfPercent + 0.01) p.push('adfPercent cannot exceed ndfPercent');
  if (finite(c.tdnPercent) && finite(c.meValueMjPerKg) && c.tdnPercent > 0) {
    const meFromTdn = c.tdnPercent * 0.1513;
    if (Math.abs(c.meValueMjPerKg - meFromTdn) > 4) p.push('meValueMjPerKg and tdnPercent disagree strongly (ME ≈ TDN% × 0.1513 MJ/kg DM) — re-check both');
  }
  return p;
}

/** Problems with one profile; empty = acceptable. `catalogueCodes` = codes that exist in the seeded catalogue. */
export function validateProfile(p: IngredientProfile, catalogueCodes: ReadonlySet<string>): string[] {
  const out: string[] = [];
  if (!CODE_RE.test(p.code)) out.push('code must be 3–63 characters: capital letters, digits, underscore or hyphen, starting with a letter');
  if (p.code.startsWith('CUSTOM_')) out.push('code may not start with CUSTOM_ (reserved for farmer-entered feeds)');
  if (p.custom) {
    if (catalogueCodes.has(p.code)) out.push('this code already exists in the catalogue');
    if (!p.nameBn || !p.nameBn.trim()) out.push('nameBn is required for a new ingredient');
    if (!p.klass || !INGREDIENT_CLASSES.includes(p.klass)) out.push('klass is required for a new ingredient');
    if (!p.composition) out.push('composition is required for a new ingredient');
    else out.push(...validateComposition(p.composition, true));
    if (!p.evidence) out.push('evidence level is required for a new ingredient');
    if (!p.sourceNote || p.sourceNote.trim().length < 5) out.push('sourceNote (where the numbers come from) is required for a new ingredient');
  } else {
    if (!catalogueCodes.has(p.code)) out.push('unknown catalogue code');
    if (p.composition) {
      out.push(...validateComposition(p.composition, false));
      if (!p.sourceNote || p.sourceNote.trim().length < 5) out.push('sourceNote is required when nutrition values are changed');
      if (!p.evidence) out.push('evidence level is required when nutrition values are changed');
    }
  }
  if (p.selection !== undefined && !['AUTO', 'MANUAL'].includes(p.selection)) out.push('unknown selection');
  for (const [k, r] of Object.entries(p.compositionRange ?? {})) {
    if (!r || !finite(r.min) || !finite(r.max) || r.min < 0 || r.min > r.max) out.push(`compositionRange.${k}: min must be ≥ 0 and ≤ max`);
    else {
      const v = p.composition?.[k as keyof CompositionValues];
      if (v !== undefined && (v < r.min - 1e-9 || v > r.max + 1e-9)) out.push(`compositionRange.${k}: the default ${v} is outside ${r.min}–${r.max}`);
    }
  }
  if (p.klass !== undefined && !INGREDIENT_CLASSES.includes(p.klass)) out.push('unknown klass');
  if (p.evidence !== undefined && !['VERIFIED', 'PROXY', 'ESTIMATE'].includes(p.evidence)) out.push('unknown evidence level');
  if (p.status !== undefined && !['ACTIVE', 'DISABLED'].includes(p.status)) out.push('unknown status');
  if (p.limits) {
    validateLimitSet('limits.', p.limits, out);
    for (const [k, v] of Object.entries(p.limits.byPurpose ?? {})) {
      if (!PURPOSES.includes(k as FeedingPurpose)) out.push(`limits.byPurpose.${k}: unknown purpose`);
      else if (v) validateLimitSet(`limits.byPurpose.${k}.`, v, out);
    }
  }
  return out;
}

// ---------------------------------------------------------------- duplicates

/** What identifies an ingredient, whichever store it lives in (catalogue row or admin profile). */
export interface IdentityRow {
  code: string;
  names: string[];
  formula?: string | undefined;
}

const squash = (v: string): string => v.toLowerCase().replace(/[^a-z0-9\u0980-\u09ff]+/g, '');

/** Identity of an admin profile (names, short name, aliases, formula). */
export function identityOf(p: IngredientProfile): IdentityRow {
  return { code: p.code, names: [p.nameBn, p.nameEn, p.shortName, ...(p.aliases ?? [])].filter((x): x is string => !!x && x.trim().length > 0), formula: p.chemicalFormula };
}

/**
 * Problems that make `p` a second record of something that already exists: the same code (ignoring case, hyphen and
 * underscore), the same name / alias, or the same chemical formula. Empty = no duplicate. Never matches the profile's own code.
 */
export function findDuplicateIdentity(p: IngredientProfile, others: readonly IdentityRow[]): string[] {
  const out: string[] = [];
  const mine = identityOf(p);
  const myCode = squash(p.code);
  const myNames = new Set(mine.names.map(squash).filter((x) => x.length >= 3));
  const myFormula = p.chemicalFormula ? squash(p.chemicalFormula) : '';
  for (const o of others) {
    if (o.code === p.code) continue;
    if (squash(o.code) === myCode) out.push(`code "${p.code}" is the same as the existing "${o.code}" (hyphen / underscore / case are ignored)`);
    const clash = o.names.find((n) => myNames.has(squash(n)));
    if (clash) out.push(`the name "${clash}" is already used by "${o.code}"`);
    if (myFormula && o.formula && squash(o.formula) === myFormula) out.push(`the chemical formula ${p.chemicalFormula} already belongs to "${o.code}"`);
  }
  return [...new Set(out)];
}

// ---------------------------------------------------------------- catalogue merge

export const VALUE_FIELDS: { key: keyof CompositionValues; field: keyof FeedIngredientRecord }[] = [
  { key: 'dmPercent', field: 'dmPercent' },
  { key: 'cpPercent', field: 'cpPercent' },
  { key: 'tdnPercent', field: 'tdnPercent' },
  { key: 'ndfPercent', field: 'ndfPercent' },
  { key: 'caPercent', field: 'caPercent' },
  { key: 'pPercent', field: 'pPercent' },
  { key: 'meValueMjPerKg', field: 'meValueMjPerKg' },
];

/** Applies overrides to catalogue rows, drops disabled ones and appends the admin-created items. */
export function mergeCatalogue(base: FeedIngredientRecord[], config: IngredientConfig): FeedIngredientRecord[] {
  const out: FeedIngredientRecord[] = [];
  for (const rec of base) {
    const prof = config.items[rec.ingredientCode];
    if (prof?.status === 'DISABLED' && !prof.custom) continue;
    if (!prof || prof.custom) {
      // an admin item can never shadow a catalogue code (validated on save): the catalogue row stays as it is
      out.push(rec);
      continue;
    }
    const merged: Record<string, unknown> = { ...rec };
    for (const { key, field } of VALUE_FIELDS) {
      const v = prof.composition?.[key];
      if (v !== undefined) merged[field] = v;
    }
    if (prof.nameBn) merged.nameBn = prof.nameBn;
    if (prof.nameEn) merged.nameEn = prof.nameEn;
    if (prof.klass) merged.klass = prof.klass;
    if (prof.selection === 'MANUAL') merged.manualOnly = true;
    out.push(merged as unknown as FeedIngredientRecord);
  }
  for (const prof of Object.values(config.items)) {
    if (!prof.custom || prof.status === 'DISABLED' || !prof.composition || prof.composition.dmPercent === undefined) continue;
    if (base.some((b) => b.ingredientCode === prof.code)) continue;
    out.push({
      ingredientCode: prof.code,
      nameBn: prof.nameBn ?? prof.code,
      nameEn: prof.nameEn ?? null,
      localNamesBn: prof.nameBn ? [prof.nameBn] : [],
      localNamesEn: prof.nameEn ? [prof.nameEn] : [],
      dmPercent: prof.composition.dmPercent,
      cpPercent: prof.composition.cpPercent ?? null,
      tdnPercent: prof.composition.tdnPercent ?? null,
      ndfPercent: prof.composition.ndfPercent ?? null,
      caPercent: prof.composition.caPercent ?? null,
      pPercent: prof.composition.pPercent ?? null,
      meValueMjPerKg: prof.composition.meValueMjPerKg ?? null,
      avgPriceBdtPerKg: null,
      speciesRestrictions: [],
      ...(prof.klass ? { klass: prof.klass } : {}),
      ...(prof.selection === 'MANUAL' ? { manualOnly: true } : {}),
    });
  }
  return out;
}

// ---------------------------------------------------------------- limits -> engine

export interface LimitContext {
  purpose: FeedingPurpose;
  /** Daily dry-matter intake of the animal, kg. */
  dmIntakeKg: number;
  /** Body weight, kg (kg-per-100-kg limits are skipped when unknown). */
  bodyWeightKg?: number | undefined;
}

export interface LimitNote {
  code: string;
  message: string;
}

/** Most restrictive max and largest min (as % of ration DM) this profile imposes on this animal. */
export function derivedPercentLimits(
  prof: IngredientProfile,
  dmPercent: number,
  ctx: LimitContext,
): { max?: number; min?: number } {
  const sets: LimitSet[] = [];
  if (prof.limits) {
    const { byPurpose, ...general } = prof.limits;
    sets.push(general);
    const p = byPurpose?.[ctx.purpose];
    if (p) sets.push(p);
  }
  const kgToPct = (kg: number): number => ((kg * dmPercent) / 100 / ctx.dmIntakeKg) * 100;
  let max: number | undefined;
  let min: number | undefined;
  const cap = (v: number): void => {
    max = max === undefined ? v : Math.min(max, v);
  };
  const floor = (v: number): void => {
    min = min === undefined ? v : Math.max(min, v);
  };
  for (const s of sets) {
    if (s.maxPercentDm !== undefined) cap(s.maxPercentDm);
    if (s.maxKgPerDay !== undefined) cap(kgToPct(s.maxKgPerDay));
    if (s.maxKgPer100kgBw !== undefined && ctx.bodyWeightKg && ctx.bodyWeightKg > 0) cap(kgToPct((s.maxKgPer100kgBw * ctx.bodyWeightKg) / 100));
    if (s.minPercentDm !== undefined) floor(s.minPercentDm);
    if (s.minKgPerDay !== undefined) floor(kgToPct(s.minKgPerDay));
  }
  return { ...(max !== undefined ? { max } : {}), ...(min !== undefined ? { min } : {}) };
}

/**
 * Puts the admin limits on the engine ingredients. The most restrictive maximum always wins (admin ∧ safety caps),
 * and a minimum that would exceed the maximum is lowered to it (reported in `notes`) so the model stays solvable.
 */
export function applyIngredientLimits(
  ingredients: FormulationIngredient[],
  config: IngredientConfig,
  ctx: LimitContext,
): { ingredients: FormulationIngredient[]; notes: LimitNote[] } {
  const notes: LimitNote[] = [];
  if (!(ctx.dmIntakeKg > 0)) return { ingredients, notes };
  const out = ingredients.map((ing) => {
    const prof = config.items[ing.code];
    if (!prof?.limits) return ing;
    const d = derivedPercentLimits(prof, ing.dmPercent, ctx);
    if (d.max === undefined && d.min === undefined) return ing;
    let max = ing.maxPercentDm;
    if (d.max !== undefined) max = max === undefined ? d.max : Math.min(max, d.max);
    let min = ing.minPercentDm;
    if (d.min !== undefined) min = min === undefined ? d.min : Math.max(min, d.min);
    if (max !== undefined && min !== undefined && min > max) {
      notes.push({ code: ing.code, message: `${ing.nameBn}: ন্যূনতম সীমা সর্বোচ্চ সীমার চেয়ে বেশি ছিল, তাই সর্বোচ্চ সীমাই মানা হয়েছে` });
      min = max;
    }
    return { ...ing, ...(max !== undefined ? { maxPercentDm: max } : {}), ...(min !== undefined && min > 0 ? { minPercentDm: min } : {}) };
  });
  return { ingredients: out, notes };
}

/** Short human summary of a profile change for the audit log. */
export function describeChange(before: IngredientProfile | undefined, after: IngredientProfile | undefined): string {
  if (!before && after) return after.custom ? 'নতুন উপাদান যোগ' : 'ওভাররাইড যোগ';
  if (before && !after) return 'ওভাররাইড মুছে ডিফল্টে ফেরা';
  if (!before || !after) return '';
  const parts: string[] = [];
  if (before.status !== after.status) parts.push(`অবস্থা ${before.status ?? 'ACTIVE'} → ${after.status ?? 'ACTIVE'}`);
  if (JSON.stringify(before.composition ?? {}) !== JSON.stringify(after.composition ?? {})) parts.push('পুষ্টিমান বদল');
  if (JSON.stringify(before.limits ?? {}) !== JSON.stringify(after.limits ?? {})) parts.push('সীমা বদল');
  if (before.klass !== after.klass) parts.push('শ্রেণি বদল');
  if (before.nameBn !== after.nameBn || before.nameEn !== after.nameEn) parts.push('নাম বদল');
  if (before.evidence !== after.evidence || before.sourceNote !== after.sourceNote) parts.push('উৎস/প্রমাণ বদল');
  if (before.noteBn !== after.noteBn) parts.push('নোট বদল');
  return parts.join(', ') || 'কোনো বদল নেই';
}
