/**
 * Pure planning for the veterinary medicine import (no database access here, so it can be tested offline).
 *
 * Rule that prevents duplicates: a record is matched to what is already in the database by
 *   1. its medicine code (or `existing_code`),
 *   2. the code of any of its variants,
 *   3. the source product id of any of its variants (site + id).
 * A match means ENRICH (fill empty fields, add only the variants that are missing); no match means CREATE.
 * If the matches point at more than one medicine, nothing is written for that record (CONFLICT) and it is reported.
 * Doctor-owned fields (withdrawal days, prescriptionRequired, doctorNotes, reviewStatus) are never in a fill.
 */

export type VariantJson = {
  code: string;
  name?: string | null;
  strength?: string | null;
  pack_size?: string | null;
  pack_unit?: string | null;
  sku?: string | null;
  price_ref_bdt?: number | null;
  price_sell_bdt?: number | null;
  stock_status?: string | null;
  listing?: { source?: string | null; source_id?: string | null } & Record<string, unknown> | null;
  images?: unknown[] | null;
};
export type RecordJson = {
  code: string;
  existing_code?: string | null;
  import_action?: string;
  product_type?: string | null;
  brand_name: string;
  brand_name_proposed?: string | null;
  display_name?: string | null;
  generic_name?: string | null;
  generic_code?: string | null;
  manufacturer?: string | null;
  company_code?: string | null;
  dosage_form?: string | null;
  category_code?: string | null;
  audience?: string | null;
  origin_tag?: string | null;
  species_hint?: string[] | null;
  animal_types?: string[] | null;
  source?: string | null;
  source_ref?: string | null;
  notes?: string | null;
  source_group?: string | null;
  source_clinical?: Record<string, unknown> | null;
  review_flags?: string[] | null;
  variants: VariantJson[];
};
export type CompanyJson = { code: string; name: string; aliases?: string[]; medicine_count?: number };
export type GenericJson = { code: string; name: string };
export type ImportDoc = {
  _meta: { companies?: CompanyJson[] } & Record<string, unknown>;
  generics: GenericJson[];
  medicines: RecordJson[];
};

/** What the database already holds for the codes/ids in the file. */
export type DbState = {
  medicinesByCode: Map<string, MedicineSnap>;
  variantsByCode: Map<string, VariantSnap>;
  variantsBySource: Map<string, VariantSnap>; // key: `${site}|${id}`
  genericsByCode: Map<string, string>; // code -> id
  genericsByNorm: Map<string, { id: string; code: string }>;
  companiesByCode: Map<string, string>;
  companiesByNorm: Map<string, { id: string; code: string }>;
};
export type MedicineSnap = {
  id: string;
  code: string;
  brandName: string;
  manufacturer: string | null;
  dosageForm: string | null;
  genericId: string | null;
  companyId: string | null;
  categoryCode: string | null;
  productType: string | null;
  hasSourceClinical: boolean;
  speciesHint: string[];
  animalTypes: string[];
  importFlagsCount: number;
  sourceGroup: string | null;
};
export type VariantSnap = {
  id: string;
  code: string;
  medicineId: string;
  medicineCode: string;
  sourceProductId: string | null;
  hasListing: boolean;
  hasImages: boolean;
};

/** Postgres JSON rejects NUL and lone surrogate halves (e.g. an emoji cut in two); control characters are also junk in text. */
export const cleanText = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
export function deepClean<T>(v: T): T {
  if (typeof v === 'string') return cleanText(v) as unknown as T;
  if (Array.isArray(v)) return v.map(deepClean) as unknown as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, deepClean(x)])) as T;
  return v;
}

/** A truncated brand ("Do" for "Doxin Vet") may be replaced by the proposed one only when the proposal looks clean. */
export function brandFix(current: string, proposed: string | null | undefined): string | null {
  const p = (proposed ?? '').trim();
  if (!p || p.length > 28 || p.toLowerCase() === current.toLowerCase()) return null;
  if (!p.toLowerCase().startsWith(current.trim().toLowerCase())) return null;
  if (current.replace(/[^A-Za-z]/g, '').length > 3) return null;
  if (/\s\d+(\s|$)|[.\s]$/.test(p)) return null;
  if (/[()/+%]|-\s|\s-|\b\d+\s*(gm?|ml|mg|kg|lit|ltr|lt|liter)\b|\b(lit|ltr|liter)\b|,/i.test(p)) return null;
  return p;
}

export const norm = (s: string | null | undefined) =>
  String(s ?? '').toLowerCase().replace(/[–—]/g, '-').replace(/\s*\+\s*/g, '+').replace(/\s+/g, ' ').trim();
const LEGAL = /\b(limited|ltd|plc|pvt|private|company|co|bangladesh|bd|inc|corporation|corp)\b/g;
export const companyNorm = (s: string | null | undefined) =>
  String(s ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9ঀ-৿ ]+/g, ' ').replace(LEGAL, ' ').replace(/\s+/g, '');
export const srcKey = (v: VariantJson): string | null => {
  const id = v.listing?.source_id;
  return id ? `${v.listing?.source ?? 'agromukam.com'}|${id}` : null;
};
const clip = (v: unknown, n: number): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, n) : null;
};
const empty = (v: string | null | undefined) => v === null || v === undefined || v.trim() === '';
/** Old, coarse categories that a more precise one may replace. */
const COARSE = new Set(['MED_VET', 'MED_VET_OTHER']);

export type VariantCreate = Record<string, unknown> & { code: string };
export type Action =
  | { kind: 'CREATE'; recordCode: string; data: Record<string, unknown>; variants: VariantCreate[] }
  | { kind: 'ENRICH'; recordCode: string; medicineId: string; medicineCode: string; fill: Record<string, unknown>; variants: VariantCreate[]; variantFills: Array<{ id: string; data: Record<string, unknown> }> }
  | { kind: 'CONFLICT'; recordCode: string; reason: string; medicines: string[] };

export type Plan = {
  actions: Action[];
  companiesToCreate: CompanyJson[];
  genericsToCreate: GenericJson[];
  preflightErrors: string[];
  counts: { create: number; enrich: number; enrichNoChange: number; conflict: number; newVariants: number; skippedVariants: number };
};

/** File-level problems that must stop the run before anything is written. */
export function preflight(doc: ImportDoc): string[] {
  const errs: string[] = [];
  const codes = new Set<string>(), vcodes = new Set<string>(), srcs = new Set<string>();
  for (const m of doc.medicines) {
    if (!m.code) errs.push('record without code');
    if (codes.has(m.code)) errs.push(`duplicate medicine code ${m.code}`);
    codes.add(m.code);
    if (!m.brand_name) errs.push(`${m.code}: no brand_name`);
    for (const v of m.variants) {
      if (vcodes.has(v.code)) errs.push(`duplicate variant code ${v.code}`);
      vcodes.add(v.code);
      const k = srcKey(v);
      if (k) {
        if (srcs.has(k)) errs.push(`duplicate source id ${k}`);
        srcs.add(k);
      }
    }
  }
  return errs.slice(0, 50);
}

export function buildPlan(rawDoc: ImportDoc, st: DbState, opts: { draft?: boolean } = {}): Plan {
  const doc = deepClean(rawDoc);
  const plan: Plan = { actions: [], companiesToCreate: [], genericsToCreate: [], preflightErrors: preflight(doc), counts: { create: 0, enrich: 0, enrichNoChange: 0, conflict: 0, newVariants: 0, skippedVariants: 0 } };

  // companies: code → name (normalised) → create
  const companyId = new Map<string, string | null>(); // json code -> db id (null = will be created)
  for (const c of doc._meta.companies ?? []) {
    const byCode = st.companiesByCode.get(c.code);
    const byName = st.companiesByNorm.get(companyNorm(c.name));
    companyId.set(c.code, byCode ?? byName?.id ?? null);
    if (!byCode && !byName) plan.companiesToCreate.push(c);
  }
  // generics: code → name → create
  const genericId = new Map<string, string | null>();
  const seenNewGeneric = new Set<string>();
  for (const g of doc.generics) {
    const id = st.genericsByCode.get(g.code) ?? st.genericsByNorm.get(norm(g.name))?.id ?? null;
    genericId.set(g.code, id);
    if (!id && !seenNewGeneric.has(g.code)) {
      plan.genericsToCreate.push(g);
      seenNewGeneric.add(g.code);
    }
  }
  for (const m of doc.medicines) {
    if (m.generic_code && !genericId.has(m.generic_code) && m.generic_name) {
      const id = st.genericsByNorm.get(norm(m.generic_name))?.id ?? null;
      genericId.set(m.generic_code, id);
      if (!id && !seenNewGeneric.has(m.generic_code)) {
        plan.genericsToCreate.push({ code: m.generic_code, name: m.generic_name });
        seenNewGeneric.add(m.generic_code);
      }
    }
  }

  for (const r of doc.medicines) {
    // 1) who in the database is this record?
    const owners = new Map<string, string>(); // medicineId -> code
    for (const c of [r.existing_code, r.code]) {
      const hit = c ? st.medicinesByCode.get(c) : undefined;
      if (hit) owners.set(hit.id, hit.code);
    }
    const found = new Map<string, VariantSnap>(); // variant json code -> db variant
    for (const v of r.variants) {
      const hit = st.variantsByCode.get(v.code) ?? (srcKey(v) ? st.variantsBySource.get(srcKey(v)!) : undefined);
      if (hit) {
        found.set(v.code, hit);
        owners.set(hit.medicineId, hit.medicineCode);
      }
    }
    if (owners.size > 1) {
      plan.counts.conflict++;
      plan.actions.push({ kind: 'CONFLICT', recordCode: r.code, reason: 'variants/code match more than one existing medicine', medicines: [...owners.values()] });
      continue;
    }
    const newVariants: VariantCreate[] = [];
    for (const v of r.variants) {
      if (found.has(v.code)) {
        plan.counts.skippedVariants++;
        continue;
      }
      const k = srcKey(v);
      const [site, sid] = k ? k.split('|') : [null, null];
      newVariants.push({
        code: v.code.slice(0, 64),
        name: clip(v.name, 400) ?? r.brand_name.slice(0, 400),
        strength: clip(v.strength, 120),
        packSize: clip(v.pack_size, 60),
        packUnit: clip(v.pack_unit, 24),
        sku: clip(v.sku, 80),
        priceRefBdt: typeof v.price_ref_bdt === 'number' ? v.price_ref_bdt : null,
        priceSellBdt: typeof v.price_sell_bdt === 'number' ? v.price_sell_bdt : null,
        stockStatus: clip(v.stock_status, 24),
        listing: v.listing ?? undefined,
        images: Array.isArray(v.images) && v.images.length ? v.images : undefined,
        sourceSite: clip(site, 80),
        sourceProductId: clip(sid, 80),
      });
    }
    plan.counts.newVariants += newVariants.length;

    const gId = r.generic_code ? (genericId.get(r.generic_code) ?? null) : null;
    const cId = r.company_code ? (companyId.get(r.company_code) ?? null) : null;

    if (owners.size === 0) {
      plan.counts.create++;
      plan.actions.push({
        kind: 'CREATE',
        recordCode: r.code,
        // genericCode/companyCode are resolved to ids by the writer after the missing generics/companies are created
        data: {
          code: r.code.slice(0, 64),
          brandName: clip(r.brand_name, 300),
          displayName: clip(r.display_name, 400) ?? clip(r.brand_name, 400),
          _genericId: gId,
          _genericCode: r.generic_code ?? null,
          manufacturer: clip(r.manufacturer, 200),
          dosageForm: clip(r.dosage_form, 80),
          categoryCode: clip(r.category_code, 64),
          audience: clip(r.audience, 16) ?? 'VET',
          originTag: clip(r.origin_tag, 24) ?? 'VET_SOURCE',
          speciesHint: r.species_hint ?? [],
          source: clip(r.source, 32),
          sourceRef: clip(r.source_ref, 500),
          notes: clip(r.notes, 4000),
          productType: clip(r.product_type, 16),
          sourceClinical: r.source_clinical ?? undefined,
          animalTypes: r.animal_types ?? [],
          importFlags: r.review_flags ?? [],
          sourceGroup: clip(r.source_group, 120),
          _companyId: cId,
          _companyCode: r.company_code ?? null,
          reviewStatus: opts.draft ? 'DRAFT' : 'ACTIVE',
          isActive: true,
        },
        variants: newVariants,
      });
      continue;
    }

    // ENRICH: fill empty fields only
    const [medId, medCode] = [...owners][0]!;
    const snap = [...st.medicinesByCode.values()].find((x) => x.id === medId)!;
    const fill: Record<string, unknown> = {};
    if (empty(snap.manufacturer) && !empty(r.manufacturer)) fill.manufacturer = clip(r.manufacturer, 200);
    if (empty(snap.dosageForm) && !empty(r.dosage_form)) fill.dosageForm = clip(r.dosage_form, 80);
    if (!snap.genericId && r.generic_code) {
      if (gId) fill.genericId = gId;
      else fill._genericCode = r.generic_code;
    }
    if (!snap.companyId && r.company_code) {
      if (cId) fill.companyId = cId;
      else fill._companyCode = r.company_code;
    }
    if (!snap.productType && r.product_type) fill.productType = clip(r.product_type, 16);
    if (!snap.hasSourceClinical && r.source_clinical) fill.sourceClinical = r.source_clinical;
    if (snap.animalTypes.length === 0 && r.animal_types?.length) fill.animalTypes = r.animal_types;
    if (snap.speciesHint.length === 0 && r.species_hint?.length) fill.speciesHint = r.species_hint;
    if (snap.importFlagsCount === 0) {
      const flags = [...(r.review_flags ?? [])];
      if (r.brand_name_proposed && norm(r.brand_name_proposed) !== norm(snap.brandName)) flags.push(`BRAND_FIX:${r.brand_name_proposed}`.slice(0, 80));
      if (flags.length) fill.importFlags = flags;
    }
    if (empty(snap.sourceGroup) && r.source_group) fill.sourceGroup = clip(r.source_group, 120);
    if ((snap.categoryCode === null || COARSE.has(snap.categoryCode)) && r.category_code && r.category_code !== snap.categoryCode && !COARSE.has(r.category_code)) fill.categoryCode = r.category_code;

    const variantFills: Array<{ id: string; data: Record<string, unknown> }> = [];
    for (const v of r.variants) {
      const hit = found.get(v.code);
      if (!hit) continue;
      const data: Record<string, unknown> = {};
      const k = srcKey(v);
      if (!hit.sourceProductId && k) {
        const [site, sid] = k.split('|');
        data.sourceSite = clip(site, 80);
        data.sourceProductId = clip(sid, 80);
      }
      if (!hit.hasListing && v.listing) data.listing = v.listing;
      if (!hit.hasImages && Array.isArray(v.images) && v.images.length) data.images = v.images;
      if (Object.keys(data).length) variantFills.push({ id: hit.id, data });
    }
    plan.counts.enrich++;
    if (Object.keys(fill).length === 0 && newVariants.length === 0 && variantFills.length === 0) plan.counts.enrichNoChange++;
    plan.actions.push({ kind: 'ENRICH', recordCode: r.code, medicineId: medId, medicineCode: medCode, fill, variants: newVariants, variantFills });
  }
  return plan;
}
