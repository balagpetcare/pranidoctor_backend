/**
 * Admin-managed layer over the three "প্রাণী ডাক্তার" products (pure functions, no DB).
 *
 * The built-in numbers/text (pd-products.ts, pd-product-content.ts) are the starting point; an admin's saved changes
 * are laid over them, and the result drives BOTH the admin screens and the ration engine:
 *   names · on/off · Ca/P/dry-matter · default price · dose tables · 1 kg recipe · how it is made · farmer's guide · vet sign-off.
 * Every change needs a reason and is logged. Changing anything that affects a ration (nutrition, doses, recipe) sends the
 * product back to "DRAFT" until a vet signs it off again.
 */
import {
  bnDigits,
  DEFAULT_PD_CATALOG,
  isPdProductCode,
  PD_PRODUCT_CODES,
  PD_PRODUCTS,
  type PdCatalog,
  type PdDairyBand,
  type PdFatteningBand,
  type PdProduct,
  type PdProductCode,
} from './pd-products.js';
import { PD_DEFAULT_CONTENT, type PdFarmerGuide, type PdRecipeLine } from './pd-product-content.js';

export type PdEvidence = 'VERIFIED' | 'PROXY' | 'ESTIMATE';
export type PdVetStatus = 'DRAFT' | 'VET_APPROVED';
/** FIXED_DOSE / GAP_FILL = wired into the ration engine (the three built-ins). CATALOG = an ordinary catalogue product. */
export type PdKind = PdProduct['kind'] | 'CATALOG';

export const PD_CATEGORIES: readonly { code: string; labelBn: string }[] = [
  { code: 'FEED_ADDITIVE', labelBn: 'ফিড অ্যাডিটিভ / প্রিমিক্স' },
  { code: 'MINERAL', labelBn: 'খনিজ মিশ্রণ' },
  { code: 'VITAMIN', labelBn: 'ভিটামিন / টনিক' },
  { code: 'FEED', labelBn: 'তৈরি খাদ্য' },
  { code: 'MEDICINE', labelBn: 'ওষুধ' },
  { code: 'EQUIPMENT', labelBn: 'সরঞ্জাম' },
  { code: 'OTHER', labelBn: 'অন্যান্য' },
];
export const isPdCategory = (c: string): boolean => PD_CATEGORIES.some((x) => x.code === c);
const BUILTIN_CATEGORY: Record<PdProductCode, string> = {
  PD_FATTENING_GURU: 'FEED_ADDITIVE',
  PD_DUDH_MASTER: 'FEED_ADDITIVE',
  PD_CALCIUM_MASTER: 'MINERAL',
};
/** A code for a new catalogue product: PD_ + capitals/digits/underscore. The three built-in codes are reserved. */
export const PD_NEW_CODE_RE = /^PD_[A-Z0-9][A-Z0-9_]{1,58}$/;

/** Fattening dose row: from this body weight (kg) upward. */
export interface PdFatteningBandIn {
  minKg: number;
  gramsPerDay: number;
}
/** Dairy dose row: up to this many litres a day; `null` = no upper limit (must be the last row). */
export interface PdDairyBandIn {
  maxLitres: number | null;
  gramsPerDay: number;
}

/** What an admin has changed for one product. Every field is optional; a missing field means "built-in value". */
export interface PdProductProfile {
  code: string;
  category?: string;
  status?: 'ACTIVE' | 'DISABLED';
  nameBn?: string;
  nameEn?: string;
  taglineBn?: string;
  aimBn?: string;
  dmPercent?: number;
  caPercentAsFed?: number;
  pPercentAsFed?: number;
  evidence?: PdEvidence;
  sourceNote?: string;
  defaultPriceTkPerKg?: number;
  packSizesKg?: number[];
  /** Optional final selling price per pack size. Missing sizes fall back to price/kg × size. */
  packPricesTk?: Record<string, number>;
  overheadTkPerKg?: number;
  fatteningBands?: PdFatteningBandIn[];
  dairyBands?: PdDairyBandIn[];
  nonLactatingGrams?: number;
  recipe?: PdRecipeLine[];
  makingStepsBn?: string[];
  farmer?: PdFarmerGuide;
  vetStatus?: PdVetStatus;
  vetApprovedBy?: string | null;
  vetApprovedAt?: string | null;
  vetNoteBn?: string | null;
  /** Bumped on every saved change (1 = first admin edit). */
  revision?: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface PdAuditEntry {
  at: string;
  actorId: string;
  code: string;
  action: 'CREATE' | 'UPDATE' | 'VET_APPROVE' | 'REVERT' | 'ARCHIVE' | 'RESTORE' | 'DUPLICATE';
  reason: string;
  change: string;
}

export interface PdProductConfig {
  version: 1;
  items: Record<string, PdProductProfile>;
  audit: PdAuditEntry[];
}

export const EMPTY_PD_CONFIG: PdProductConfig = { version: 1, items: {}, audit: [] };
export const MAX_PD_AUDIT_ENTRIES = 500;

export function normalisePdConfig(raw: unknown): PdProductConfig {
  const o = (raw ?? {}) as Partial<PdProductConfig>;
  return {
    version: 1,
    items: o.items && typeof o.items === 'object' ? o.items : {},
    audit: Array.isArray(o.audit) ? o.audit : [],
  };
}

// ---------------------------------------------------------------- the effective (built-in + admin changes) product

export interface PdRecipeComputed {
  lines: (PdRecipeLine & { grams: number; costTk: number })[];
  totalGrams: number;
  materialCostTkPerKg: number;
  /** material + overhead, BDT per kg of product. */
  landedCostTkPerKg: number;
}

export interface PdResolvedProduct {
  code: string;
  kind: PdKind;
  category: string;
  /** true = one of the three built-in products the ration engine uses. */
  engineLinked: boolean;
  /** true = an admin has changed something from the built-in values. */
  overridden: boolean;
  status: 'ACTIVE' | 'DISABLED';
  nameBn: string;
  nameEn: string;
  taglineBn: string;
  aimBn: string;
  dmPercent: number;
  caPercentAsFed: number;
  pPercentAsFed: number;
  evidence: PdEvidence | null;
  sourceNote: string | null;
  defaultPriceTkPerKg: number;
  packSizesKg: number[];
  packPricesTk: Record<string, number>;
  overheadTkPerKg: number;
  fatteningBands: PdFatteningBandIn[] | null;
  dairyBands: PdDairyBandIn[] | null;
  nonLactatingGrams: number | null;
  recipe: PdRecipeLine[];
  makingStepsBn: string[];
  farmer: PdFarmerGuide;
  vetStatus: PdVetStatus;
  vetApprovedBy: string | null;
  vetApprovedAt: string | null;
  vetNoteBn: string | null;
  revision: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

const bandsOf = (
  code: string
): { fatt: PdFatteningBandIn[] | null; dairy: PdDairyBandIn[] | null; nonLact: number | null } => {
  if (code === 'PD_FATTENING_GURU')
    return {
      fatt: DEFAULT_PD_CATALOG.fatteningBands.map((b) => ({
        minKg: b.minKg,
        gramsPerDay: b.gramsPerDay,
      })),
      dairy: null,
      nonLact: null,
    };
  if (code === 'PD_DUDH_MASTER') {
    return {
      fatt: null,
      dairy: DEFAULT_PD_CATALOG.dairyBands.map((b) => ({
        maxLitres: Number.isFinite(b.maxLitres) ? b.maxLitres : null,
        gramsPerDay: b.gramsPerDay,
      })),
      nonLact: DEFAULT_PD_CATALOG.nonLactatingGrams,
    };
  }
  return { fatt: null, dairy: null, nonLact: null };
};

const EMPTY_FARMER: PdFarmerGuide = {
  canMakeAtHome: false,
  homeMakingNoteBn: '',
  homeMixStepsBn: [],
  howToFeedBn: [],
  storageBn: '',
  cautionsBn: [],
};

interface PdBase {
  kind: PdKind;
  category: string;
  nameBn: string;
  nameEn: string;
  taglineBn: string;
  aimBn: string;
  dmPercent: number;
  caPercentAsFed: number;
  pPercentAsFed: number;
  defaultPriceTkPerKg: number;
  packSizesKg: number[];
  packPricesTk: Record<string, number>;
  overheadTkPerKg: number;
  recipe: PdRecipeLine[];
  makingStepsBn: string[];
  farmer: PdFarmerGuide;
}

/** What a product looks like before any admin change: the built-in sheet for the three engine products, an empty shell for the rest. */
function baseOf(code: string, p: PdProductProfile | undefined): PdBase {
  if (isPdProductCode(code)) {
    const b = PD_PRODUCTS[code];
    const c = PD_DEFAULT_CONTENT[code];
    return {
      kind: b.kind,
      category: BUILTIN_CATEGORY[code],
      nameBn: b.nameBn,
      nameEn: b.nameEn,
      taglineBn: c.taglineBn,
      aimBn: c.aimBn,
      dmPercent: b.dmPercent,
      caPercentAsFed: b.caPercentAsFed,
      pPercentAsFed: b.pPercentAsFed,
      defaultPriceTkPerKg: b.defaultPriceTkPerKg,
      packSizesKg: [...b.packSizesKg],
      packPricesTk: {},
      overheadTkPerKg: c.overheadTkPerKg,
      recipe: c.recipe,
      makingStepsBn: c.makingStepsBn,
      farmer: c.farmer,
    };
  }
  return {
    kind: 'CATALOG',
    category: 'OTHER',
    nameBn: p?.nameBn ?? code,
    nameEn: p?.nameEn ?? code,
    taglineBn: '',
    aimBn: '',
    dmPercent: 100,
    caPercentAsFed: 0,
    pPercentAsFed: 0,
    defaultPriceTkPerKg: 0,
    packSizesKg: [],
    packPricesTk: {},
    overheadTkPerKg: 0,
    recipe: [],
    makingStepsBn: [],
    farmer: EMPTY_FARMER,
  };
}

/** Built-in values (or the empty shell for a catalogue product) with the saved changes laid over them. */
export function resolvePdProduct(
  code: string,
  config: PdProductConfig = EMPTY_PD_CONFIG
): PdResolvedProduct {
  const p = config.items[code];
  const base = baseOf(code, p);
  const b = bandsOf(code);
  const builtin = isPdProductCode(code);
  return {
    code,
    kind: base.kind,
    category: p?.category ?? base.category,
    engineLinked: builtin,
    overridden: builtin ? p !== undefined : true,
    status: p?.status ?? 'ACTIVE',
    nameBn: p?.nameBn ?? base.nameBn,
    nameEn: p?.nameEn ?? base.nameEn,
    taglineBn: p?.taglineBn ?? base.taglineBn,
    aimBn: p?.aimBn ?? base.aimBn,
    dmPercent: p?.dmPercent ?? base.dmPercent,
    caPercentAsFed: p?.caPercentAsFed ?? base.caPercentAsFed,
    pPercentAsFed: p?.pPercentAsFed ?? base.pPercentAsFed,
    evidence: p?.evidence ?? null,
    sourceNote: p?.sourceNote ?? null,
    defaultPriceTkPerKg: p?.defaultPriceTkPerKg ?? base.defaultPriceTkPerKg,
    packSizesKg: p?.packSizesKg ?? base.packSizesKg,
    packPricesTk: p?.packPricesTk ?? base.packPricesTk,
    overheadTkPerKg: p?.overheadTkPerKg ?? base.overheadTkPerKg,
    fatteningBands: p?.fatteningBands ?? b.fatt,
    dairyBands: p?.dairyBands ?? b.dairy,
    nonLactatingGrams: p?.nonLactatingGrams ?? b.nonLact,
    recipe: p?.recipe ?? base.recipe,
    makingStepsBn: p?.makingStepsBn ?? base.makingStepsBn,
    farmer: p?.farmer ?? base.farmer,
    vetStatus: p?.vetStatus ?? 'DRAFT',
    vetApprovedBy: p?.vetApprovedBy ?? null,
    vetApprovedAt: p?.vetApprovedAt ?? null,
    vetNoteBn: p?.vetNoteBn ?? null,
    revision: p?.revision ?? 0,
    updatedAt: p?.updatedAt ?? null,
    updatedBy: p?.updatedBy ?? null,
  };
}

export function resolveAllPdProducts(
  config: PdProductConfig = EMPTY_PD_CONFIG
): PdResolvedProduct[] {
  return PD_PRODUCT_CODES.map((c) => resolvePdProduct(c, config));
}

// ---------------------------------------------------------------- recipe arithmetic

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** Grams / cost of every line for 1 kg of product; the carrier line takes whatever is left to reach 1000 g. */
export function computeRecipe(
  lines: readonly PdRecipeLine[],
  overheadTkPerKg: number
): PdRecipeComputed {
  const others = lines.filter((l) => !l.carrier).reduce((s, l) => s + l.gramsPerKg, 0);
  const carrierGrams = Math.max(0, 1000 - others);
  const out = lines.map((l) => {
    const grams = l.carrier ? carrierGrams : l.gramsPerKg;
    return { ...l, grams: r2(grams), costTk: r2((grams / 1000) * l.priceTkPerKg) };
  });
  const totalGrams = r2(out.reduce((s, l) => s + l.grams, 0));
  const material = r2(out.reduce((s, l) => s + l.costTk, 0));
  return {
    lines: out,
    totalGrams,
    materialCostTkPerKg: material,
    landedCostTkPerKg: r2(material + overheadTkPerKg),
  };
}

// ---------------------------------------------------------------- engine catalogue

const fattLabel = (rows: readonly PdFatteningBandIn[], i: number): string => {
  const cur = rows[i]!;
  const next = rows[i + 1];
  return next
    ? `${bnDigits(cur.minKg)}–${bnDigits(next.minKg)} কেজি`
    : `${bnDigits(cur.minKg)} কেজির বেশি`;
};
const dairyLabel = (rows: readonly PdDairyBandIn[], i: number): string => {
  const cur = rows[i]!;
  const prev = rows[i - 1];
  if (cur.maxLitres === null) return `${bnDigits(prev?.maxLitres ?? 0)} লিটারের বেশি`;
  if (!prev || prev.maxLitres === null) return `দৈনিক ${bnDigits(cur.maxLitres)} লিটার পর্যন্ত`;
  return `${bnDigits(Math.floor(prev.maxLitres) + 1)}–${bnDigits(cur.maxLitres)} লিটার`;
};

/** The engine's view: products (with admin names/composition/price/on-off) and the dose tables. */
export function resolvePdCatalog(config: PdProductConfig | null | undefined): PdCatalog {
  if (!config) return DEFAULT_PD_CATALOG;
  const resolved = Object.fromEntries(
    PD_PRODUCT_CODES.map((c) => [c, resolvePdProduct(c, config)])
  ) as Record<PdProductCode, PdResolvedProduct>;
  const products = Object.fromEntries(
    PD_PRODUCT_CODES.map((c) => {
      const r = resolved[c];
      const base = PD_PRODUCTS[c];
      const p: PdProduct = {
        ...base,
        nameBn: r.nameBn,
        nameEn: r.nameEn,
        dmPercent: r.dmPercent,
        caPercentAsFed: r.caPercentAsFed,
        pPercentAsFed: r.pPercentAsFed,
        defaultPriceTkPerKg: r.defaultPriceTkPerKg,
        packSizesKg: r.packSizesKg,
        disabled: r.status === 'DISABLED',
        vetApproved: r.vetStatus === 'VET_APPROVED',
      };
      return [c, p];
    })
  ) as Record<PdProductCode, PdProduct>;
  const fRows = resolved.PD_FATTENING_GURU.fatteningBands ?? [];
  const dRows = resolved.PD_DUDH_MASTER.dairyBands ?? [];
  const fatteningBands: PdFatteningBand[] = fRows.map((b, i) => ({
    minKg: b.minKg,
    labelBn: fattLabel(fRows, i),
    gramsPerDay: b.gramsPerDay,
  }));
  const dairyBands: PdDairyBand[] = dRows.map((b, i) => ({
    maxLitres: b.maxLitres ?? Infinity,
    labelBn: dairyLabel(dRows, i),
    gramsPerDay: b.gramsPerDay,
  }));
  return {
    products,
    fatteningBands,
    dairyBands,
    nonLactatingGrams:
      resolved.PD_DUDH_MASTER.nonLactatingGrams ?? DEFAULT_PD_CATALOG.nonLactatingGrams,
  };
}

// ---------------------------------------------------------------- validation

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Problems with the effective product; empty = acceptable. */
export function validatePdProduct(r: PdResolvedProduct): string[] {
  const p: string[] = [];
  if (!nonEmpty(r.nameBn)) p.push('nameBn is required');
  if (!nonEmpty(r.nameEn)) p.push('nameEn is required');
  if (!(finite(r.dmPercent) && r.dmPercent >= 50 && r.dmPercent <= 100))
    p.push('dmPercent must be between 50 and 100');
  if (!(finite(r.caPercentAsFed) && r.caPercentAsFed >= 0 && r.caPercentAsFed <= 40))
    p.push('caPercentAsFed must be between 0 and 40');
  if (!(finite(r.pPercentAsFed) && r.pPercentAsFed >= 0 && r.pPercentAsFed <= 25))
    p.push('pPercentAsFed must be between 0 and 25');
  if (r.code === 'PD_DUDH_MASTER' && r.caPercentAsFed > 1)
    p.push(
      'দুধ মাস্টার শুষ্ক/গর্ভবতী গাভীকেও দেওয়া হয়, তাই এতে ক্যালসিয়াম ১%-এর বেশি রাখা যাবে না (মিল্ক ফিভারের ঝুঁকি)'
    );
  if (r.code === 'PD_FATTENING_GURU' && r.pPercentAsFed > 3)
    p.push('ফ্যাটেনিং গুরুতে ফসফরাস ৩%-এর বেশি রাখা যাবে না (রেশনের Ca:P ইঞ্জিন ঠিক করে)');
  if (
    !(finite(r.defaultPriceTkPerKg) && r.defaultPriceTkPerKg > 0 && r.defaultPriceTkPerKg <= 100000)
  )
    p.push('defaultPriceTkPerKg must be a positive number');
  if (!(finite(r.overheadTkPerKg) && r.overheadTkPerKg >= 0 && r.overheadTkPerKg <= 10000))
    p.push('overheadTkPerKg must be 0 or more');
  if (!isPdCategory(r.category)) p.push('unknown category');
  if (
    (r.kind !== 'CATALOG' && r.packSizesKg.length === 0) ||
    r.packSizesKg.some((s) => !(finite(s) && s > 0 && s <= 1000))
  )
    p.push('packSizesKg must be a list of positive sizes (required for engine products)');
  if (r.evidence !== null && !['VERIFIED', 'PROXY', 'ESTIMATE'].includes(r.evidence))
    p.push('unknown evidence level');

  const grams = (v: unknown): boolean => finite(v) && v >= 10 && v <= 500;
  if (r.code === 'PD_FATTENING_GURU') {
    const rows = r.fatteningBands ?? [];
    if (rows.length === 0) p.push('fatteningBands: at least one row is required');
    rows.forEach((b, i) => {
      if (!(finite(b.minKg) && b.minKg >= 0 && b.minKg <= 2000))
        p.push(`fatteningBands[${i}].minKg is not a valid weight`);
      if (!grams(b.gramsPerDay))
        p.push(`fatteningBands[${i}].gramsPerDay must be between 10 and 500`);
      if (i > 0 && b.minKg <= rows[i - 1]!.minKg)
        p.push(`fatteningBands[${i}].minKg must be larger than the row above`);
      if (i > 0 && b.gramsPerDay < rows[i - 1]!.gramsPerDay)
        p.push(`fatteningBands[${i}]: a heavier animal cannot get a smaller dose`);
    });
  }
  if (r.code === 'PD_DUDH_MASTER') {
    const rows = r.dairyBands ?? [];
    if (rows.length === 0) p.push('dairyBands: at least one row is required');
    rows.forEach((b, i) => {
      const last = i === rows.length - 1;
      if (last && b.maxLitres !== null)
        p.push('dairyBands: the last row must have no upper limit (maxLitres = null)');
      if (!last && !(finite(b.maxLitres) && b.maxLitres > 0 && b.maxLitres <= 200))
        p.push(`dairyBands[${i}].maxLitres must be between 0 and 200`);
      if (!grams(b.gramsPerDay)) p.push(`dairyBands[${i}].gramsPerDay must be between 10 and 500`);
      const prev = rows[i - 1];
      if (prev && finite(b.maxLitres) && finite(prev.maxLitres) && b.maxLitres <= prev.maxLitres)
        p.push(`dairyBands[${i}].maxLitres must be larger than the row above`);
      if (prev && b.gramsPerDay < prev.gramsPerDay)
        p.push(`dairyBands[${i}]: a higher-yielding cow cannot get a smaller dose`);
    });
    if (!grams(r.nonLactatingGrams)) p.push('nonLactatingGrams must be between 10 and 500');
  }

  // recipe
  const carriers = r.recipe.filter((l) => l.carrier);
  if (r.recipe.length === 0 && r.kind !== 'CATALOG')
    p.push('recipe: at least one line is required');
  if (carriers.length > 1) p.push('recipe: only one carrier line is allowed');
  const ids = new Set<string>();
  for (const l of r.recipe) {
    if (!nonEmpty(l.id) || ids.has(l.id)) p.push(`recipe: duplicate or empty line id "${l.id}"`);
    ids.add(l.id);
    if (!nonEmpty(l.nameBn)) p.push('recipe: every line needs a name');
    if (!(finite(l.priceTkPerKg) && l.priceTkPerKg >= 0))
      p.push(`recipe "${l.nameBn}": price must be 0 or more`);
    if (!l.carrier && !(finite(l.gramsPerKg) && l.gramsPerKg > 0 && l.gramsPerKg <= 1000))
      p.push(`recipe "${l.nameBn}": grams per kg must be between 0 and 1000`);
  }
  const others = r.recipe
    .filter((l) => !l.carrier)
    .reduce((s, l) => s + (finite(l.gramsPerKg) ? l.gramsPerKg : 0), 0);
  if (others > 1000.5)
    p.push(`recipe: the lines add up to ${r2(others)} g — more than 1000 g in 1 kg`);
  if (r.recipe.length > 0 && carriers.length === 0 && Math.abs(others - 1000) > 1)
    p.push(
      `recipe: the lines add up to ${r2(others)} g; with no carrier line the total must be 1000 g`
    );
  if (r.makingStepsBn.some((s) => !nonEmpty(s))) p.push('makingStepsBn: empty step');
  if (r.farmer.canMakeAtHome && r.farmer.homeMixStepsBn.length === 0)
    p.push('farmer: steps are needed when the farmer can make it at home');
  return p;
}

// ---------------------------------------------------------------- applying a change

export type PdProfilePatch = Partial<
  Omit<
    PdProductProfile,
    | 'code'
    | 'revision'
    | 'updatedAt'
    | 'updatedBy'
    | 'vetStatus'
    | 'vetApprovedBy'
    | 'vetApprovedAt'
    | 'vetNoteBn'
  >
>;

/** Fields that change what a ration contains or costs. Changing any of them voids the vet's sign-off. */
export const PD_SAFETY_FIELDS = [
  'dmPercent',
  'caPercentAsFed',
  'pPercentAsFed',
  'fatteningBands',
  'dairyBands',
  'nonLactatingGrams',
  'recipe',
] as const;

/** JSON with object keys sorted (and undefined dropped), so {a,b} and {b,a} compare equal. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0
          )
        )
      : x
  );
const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

/** Which fields of the patch actually differ from what is saved now (so a no-op save is not logged as a change). */
export function changedFields(before: PdResolvedProduct, patch: PdProfilePatch): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (!same((before as unknown as Record<string, unknown>)[k], v)) out.push(k);
  }
  return out;
}

export interface PdApplyOptions {
  actorId: string;
  now: string;
  /** Vet signs off the product as it is after this change. */
  approve?: boolean;
  vetNoteBn?: string | undefined;
}

/** The new profile after `patch` (unchanged fields keep their value). Does not validate — call validatePdProduct on the result. */
export function applyPdPatch(
  code: string,
  existing: PdProductProfile | undefined,
  patch: PdProfilePatch,
  changed: string[],
  o: PdApplyOptions
): PdProductProfile {
  const next: PdProductProfile = { ...(existing ?? { code }), code };
  for (const k of changed)
    (next as unknown as Record<string, unknown>)[k] = (patch as unknown as Record<string, unknown>)[
      k
    ];
  const touchedSafety = changed.some((k) => (PD_SAFETY_FIELDS as readonly string[]).includes(k));
  if (o.approve) {
    next.vetStatus = 'VET_APPROVED';
    next.vetApprovedBy = o.actorId;
    next.vetApprovedAt = o.now;
    next.vetNoteBn = o.vetNoteBn?.trim() || null;
  } else if (touchedSafety && next.vetStatus === 'VET_APPROVED') {
    next.vetStatus = 'DRAFT';
    next.vetApprovedBy = null;
    next.vetApprovedAt = null;
  }
  next.revision = (existing?.revision ?? 0) + 1;
  next.updatedAt = o.now;
  next.updatedBy = o.actorId;
  return next;
}

export const PD_FIELD_LABEL_BN: Record<string, string> = {
  status: 'অবস্থা',
  category: 'ক্যাটাগরি',
  nameBn: 'বাংলা নাম',
  nameEn: 'ইংরেজি নাম',
  taglineBn: 'সংক্ষিপ্ত পরিচিতি',
  aimBn: 'উদ্দেশ্য',
  dmPercent: 'শুষ্ক পদার্থ',
  caPercentAsFed: 'ক্যালসিয়াম',
  pPercentAsFed: 'ফসফরাস',
  evidence: 'প্রমাণের স্তর',
  sourceNote: 'উৎস',
  defaultPriceTkPerKg: 'ডিফল্ট দাম',
  packSizesKg: 'প্যাক সাইজ',
  overheadTkPerKg: 'ওভারহেড',
  fatteningBands: 'ওজন অনুযায়ী ডোজ',
  dairyBands: 'দুধ অনুযায়ী ডোজ',
  nonLactatingGrams: 'শুষ্ক/গর্ভবতী ডোজ',
  recipe: '১ কেজির রেসিপি',
  makingStepsBn: 'বানানোর ধাপ',
  farmer: 'খামারির নির্দেশনা',
};

export function describePdChange(changed: readonly string[], approve: boolean): string {
  const parts = changed.map((k) => PD_FIELD_LABEL_BN[k] ?? k);
  if (approve) parts.push('পশুচিকিৎসকের অনুমোদন');
  return parts.length > 0 ? parts.join(', ') : '(কোনো পরিবর্তন নেই)';
}

// ---------------------------------------------------------------- list columns & new products

/** The few fields a list page needs, taken from the effective product (stored as plain columns so lists never load the full sheet). */
export interface PdSummaryColumns {
  nameBn: string;
  nameEn: string;
  taglineBn: string | null;
  category: string;
  kind: PdKind;
  status: 'ACTIVE' | 'DISABLED';
  vetStatus: PdVetStatus;
  priceTkPerKg: number;
  /** Landed cost of 1 kg from the recipe, or null when the product has no recipe. */
  costTkPerKg: number | null;
  revision: number;
}

export function pdSummaryColumns(r: PdResolvedProduct): PdSummaryColumns {
  return {
    nameBn: r.nameBn,
    nameEn: r.nameEn,
    taglineBn: r.taglineBn.trim() === '' ? null : r.taglineBn,
    category: r.category,
    kind: r.kind,
    status: r.status,
    vetStatus: r.vetStatus,
    priceTkPerKg: r.defaultPriceTkPerKg,
    costTkPerKg:
      r.recipe.length > 0 ? computeRecipe(r.recipe, r.overheadTkPerKg).landedCostTkPerKg : null,
    revision: r.revision,
  };
}

export interface PdNewProductInput {
  code: string;
  nameBn: string;
  nameEn: string;
  category: string;
  defaultPriceTkPerKg: number;
  taglineBn?: string | undefined;
  packSizesKg?: number[] | undefined;
  packPricesTk?: Record<string, number> | undefined;
}

/** Problems with the identity of a new catalogue product (the rest is checked by validatePdProduct). */
export function validateNewPdCode(code: string): string[] {
  const p: string[] = [];
  if (!PD_NEW_CODE_RE.test(code))
    p.push(
      'code must start with PD_ and use capital letters, digits and underscore (3–60 characters)'
    );
  if (isPdProductCode(code)) p.push('this code is reserved for a built-in product');
  return p;
}

/** The first saved profile of a new catalogue product. */
export function newPdProfile(
  input: PdNewProductInput,
  actorId: string,
  now: string
): PdProductProfile {
  const out: PdProductProfile = {
    code: input.code,
    category: input.category,
    status: 'ACTIVE',
    nameBn: input.nameBn.trim(),
    nameEn: input.nameEn.trim(),
    defaultPriceTkPerKg: input.defaultPriceTkPerKg,
    vetStatus: 'DRAFT',
    revision: 1,
    updatedAt: now,
    updatedBy: actorId,
  };
  if (input.taglineBn && input.taglineBn.trim()) out.taglineBn = input.taglineBn.trim();
  if (input.packSizesKg && input.packSizesKg.length > 0) out.packSizesKg = input.packSizesKg;
  if (input.packPricesTk && Object.keys(input.packPricesTk).length > 0)
    out.packPricesTk = input.packPricesTk;
  return out;
}

/** A copy of any product as a NEW catalogue product (never engine-linked), with its recipe, steps and guide. */
export function duplicatePdProfile(
  source: PdResolvedProduct,
  newCode: string,
  actorId: string,
  now: string
): PdProductProfile {
  const out: PdProductProfile = {
    code: newCode,
    category: source.category,
    status: 'DISABLED',
    nameBn: `${source.nameBn} (কপি)`,
    nameEn: `${source.nameEn} (copy)`,
    taglineBn: source.taglineBn,
    aimBn: source.aimBn,
    dmPercent: source.dmPercent,
    caPercentAsFed: source.caPercentAsFed,
    pPercentAsFed: source.pPercentAsFed,
    defaultPriceTkPerKg: source.defaultPriceTkPerKg,
    packSizesKg: [...source.packSizesKg],
    packPricesTk: { ...source.packPricesTk },
    overheadTkPerKg: source.overheadTkPerKg,
    recipe: source.recipe.map((l) => ({ ...l })),
    makingStepsBn: [...source.makingStepsBn],
    farmer: {
      ...source.farmer,
      homeMixStepsBn: [...source.farmer.homeMixStepsBn],
      howToFeedBn: [...source.farmer.howToFeedBn],
      cautionsBn: [...source.farmer.cautionsBn],
    },
    vetStatus: 'DRAFT',
    revision: 1,
    updatedAt: now,
    updatedBy: actorId,
  };
  if (source.evidence) out.evidence = source.evidence as PdEvidence;
  if (source.sourceNote) out.sourceNote = source.sourceNote;
  return out;
}
