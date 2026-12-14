/**
 * Supplier-specific COA and batch-level nutritional specifications (pure, no DB).
 *
 * The ingredient's own profile holds the DEFAULT numbers. A spec says "this supplier's product (or this exact batch) analyses
 * differently": it overrides only the fields it lists, for the period it is valid. Which spec applies is decided here:
 *
 *   BATCH  (the batch the farm actually has, optionally pinned to its supplier)
 *   > SUPPLIER (that supplier's typical COA)
 *   > DEFAULT  (the ingredient profile — also the fallback when a spec is missing, expired or archived, with a warning)
 *
 * Nothing is hardcoded per ingredient: every number comes from the profile or the spec rows.
 */
import type { FeedIngredientRecord } from './adapter.js';
import { VALUE_FIELDS, validateComposition, type CompositionValues, type IngredientProfile, type ValueRange } from './ingredient-config.js';

export type SpecScope = 'SUPPLIER' | 'BATCH';
export type SpecStatus = 'ACTIVE' | 'ARCHIVED';

export interface IngredientSpec {
  id: string;
  ingredientCode: string;
  scope: SpecScope;
  supplierCode: string | null;
  supplierName: string;
  /** Required for BATCH. */
  batchNo: string | null;
  /** Only the fields the COA reports; the rest come from the ingredient profile. */
  composition: CompositionValues;
  /** Certificate of analysis reference (number / lab / file id). Required: no anonymous numbers. */
  coaRef: string;
  /** Date the sample was analysed (YYYY-MM-DD). */
  analysedOn: string | null;
  validFrom: string | null;
  validUntil: string | null;
  status: SpecStatus;
  note: string | null;
}

/** What the farm / request says it has: supplier and / or batch per ingredient code. */
export interface SpecSelection {
  supplierCode?: string | undefined;
  batchNo?: string | undefined;
}

export type SpecLevel = 'BATCH' | 'SUPPLIER' | 'DEFAULT';

export interface SpecWarning {
  code: 'BATCH_NOT_FOUND' | 'BATCH_EXPIRED' | 'SUPPLIER_SPEC_NOT_FOUND' | 'SUPPLIER_SPEC_EXPIRED' | 'SPEC_OUTSIDE_RANGE';
  ingredientCode: string;
  messageBn: string;
}

export interface AppliedSpec {
  ingredientCode: string;
  level: SpecLevel;
  specId: string | null;
  supplierName: string | null;
  batchNo: string | null;
  coaRef: string | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Problems with one spec; empty = acceptable. `range` = the ingredient profile's typical band (outside it is a warning, above physical limits an error). */
export function validateSpec(s: Pick<IngredientSpec, 'scope' | 'supplierCode' | 'supplierName' | 'batchNo' | 'composition' | 'coaRef' | 'analysedOn' | 'validFrom' | 'validUntil'>): string[] {
  const p: string[] = [];
  if (s.scope !== 'SUPPLIER' && s.scope !== 'BATCH') p.push('scope must be SUPPLIER or BATCH');
  if (!s.supplierName || s.supplierName.trim().length < 2) p.push('supplierName is required');
  if (!s.supplierCode || !s.supplierCode.trim()) p.push('supplierCode is required (it is how a farm selects this supplier)');
  if (s.scope === 'BATCH' && (!s.batchNo || !s.batchNo.trim())) p.push('batchNo is required for a batch spec');
  if (s.scope === 'SUPPLIER' && s.batchNo) p.push('a supplier spec cannot carry a batchNo (use scope BATCH)');
  if (!s.coaRef || s.coaRef.trim().length < 3) p.push('coaRef (certificate of analysis reference) is required');
  if (!s.composition || Object.keys(s.composition).length === 0) p.push('composition must list at least one analysed value');
  else p.push(...validateComposition(s.composition, false));
  for (const [k, v] of [['analysedOn', s.analysedOn], ['validFrom', s.validFrom], ['validUntil', s.validUntil]] as const) {
    if (v && !DATE_RE.test(v)) p.push(`${k} must be YYYY-MM-DD`);
  }
  if (s.validFrom && s.validUntil && s.validFrom > s.validUntil) p.push('validFrom is after validUntil');
  return p;
}

/** Values of a spec that fall outside the ingredient's typical band (a COA can legitimately differ — this only flags it). */
export function outsideRange(composition: CompositionValues, range: IngredientProfile['compositionRange']): { key: keyof CompositionValues; value: number; range: ValueRange }[] {
  const out: { key: keyof CompositionValues; value: number; range: ValueRange }[] = [];
  for (const [k, r] of Object.entries(range ?? {})) {
    const v = composition[k as keyof CompositionValues];
    if (v !== undefined && r && (v < r.min - 1e-9 || v > r.max + 1e-9)) out.push({ key: k as keyof CompositionValues, value: v, range: r });
  }
  return out;
}

const inPeriod = (s: IngredientSpec, today: string): boolean => (!s.validFrom || s.validFrom <= today) && (!s.validUntil || s.validUntil >= today);

/** The spec that applies to one ingredient, with the reason when a more specific one could not be used. */
export function pickSpec(specs: readonly IngredientSpec[], ingredientCode: string, sel: SpecSelection | undefined, today: string): { spec: IngredientSpec | null; level: SpecLevel; warnings: SpecWarning[] } {
  const warnings: SpecWarning[] = [];
  const mine = specs.filter((s) => s.ingredientCode === ingredientCode && s.status === 'ACTIVE');
  if (sel?.batchNo) {
    const batches = mine.filter((s) => s.scope === 'BATCH' && s.batchNo === sel.batchNo && (!sel.supplierCode || s.supplierCode === sel.supplierCode));
    const usable = batches.find((s) => inPeriod(s, today));
    if (usable) return { spec: usable, level: 'BATCH', warnings };
    warnings.push(
      batches.length > 0
        ? { code: 'BATCH_EXPIRED', ingredientCode, messageBn: `ব্যাচ ${sel.batchNo}-এর COA-এর মেয়াদ নেই; পরের ধাপের মান ধরা হয়েছে।` }
        : { code: 'BATCH_NOT_FOUND', ingredientCode, messageBn: `ব্যাচ ${sel.batchNo}-এর COA পাওয়া যায়নি; পরের ধাপের মান ধরা হয়েছে।` },
    );
  }
  const supplierCode = sel?.supplierCode;
  if (supplierCode) {
    const sup = mine.filter((s) => s.scope === 'SUPPLIER' && s.supplierCode === supplierCode);
    const usable = sup.find((s) => inPeriod(s, today));
    if (usable) return { spec: usable, level: 'SUPPLIER', warnings };
    warnings.push(
      sup.length > 0
        ? { code: 'SUPPLIER_SPEC_EXPIRED', ingredientCode, messageBn: `সরবরাহকারী ${supplierCode}-এর COA-এর মেয়াদ নেই; ডিফল্ট মান ধরা হয়েছে।` }
        : { code: 'SUPPLIER_SPEC_NOT_FOUND', ingredientCode, messageBn: `সরবরাহকারী ${supplierCode}-এর COA পাওয়া যায়নি; ডিফল্ট মান ধরা হয়েছে।` },
    );
  }
  return { spec: null, level: 'DEFAULT', warnings };
}

export interface ApplySpecsResult {
  records: FeedIngredientRecord[];
  applied: AppliedSpec[];
  warnings: SpecWarning[];
}

/**
 * Lays the chosen spec over each selected ingredient's numbers. Records without a selection (or without a usable spec) pass through
 * untouched, so a request that names no supplier / batch behaves exactly as before.
 */
export function applySpecs(
  records: readonly FeedIngredientRecord[],
  specs: readonly IngredientSpec[],
  selections: Readonly<Record<string, SpecSelection>> | undefined,
  today: string,
  ranges: Readonly<Record<string, IngredientProfile['compositionRange']>> = {},
): ApplySpecsResult {
  const applied: AppliedSpec[] = [];
  const warnings: SpecWarning[] = [];
  if (!selections || Object.keys(selections).length === 0 || specs.length === 0) return { records: [...records], applied, warnings };
  const out = records.map((rec) => {
    const sel = selections[rec.ingredientCode];
    if (!sel || (!sel.batchNo && !sel.supplierCode)) return rec;
    const picked = pickSpec(specs, rec.ingredientCode, sel, today);
    warnings.push(...picked.warnings);
    if (!picked.spec) return rec;
    const merged: Record<string, unknown> = { ...rec };
    for (const { key, field } of VALUE_FIELDS) {
      const v = picked.spec.composition[key];
      if (v !== undefined && finite(v)) merged[field] = v;
    }
    for (const o of outsideRange(picked.spec.composition, ranges[rec.ingredientCode])) {
      warnings.push({ code: 'SPEC_OUTSIDE_RANGE', ingredientCode: rec.ingredientCode, messageBn: `COA-এর ${String(o.key)} ${o.value} সাধারণ সীমা ${o.range.min}–${o.range.max}-এর বাইরে; COA মিলিয়ে দেখুন।` });
    }
    applied.push({ ingredientCode: rec.ingredientCode, level: picked.level, specId: picked.spec.id, supplierName: picked.spec.supplierName, batchNo: picked.spec.batchNo, coaRef: picked.spec.coaRef });
    return merged as unknown as FeedIngredientRecord;
  });
  return { records: out, applied, warnings };
}
