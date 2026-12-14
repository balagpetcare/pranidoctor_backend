/**
 * Coverage matrix for brand-priority lists (pure): for one species family, one row per (active ingredient(s), dosage form)
 * telling the admin whether a list exists, whether it is healthy, and why a brand is not usable.
 */
import { genericKeyOf, listIsCurrent, type SponsorListRow } from './deworm.sponsor.rules.js';

export type BrandIssue = 'UNVERIFIED' | 'INACTIVE' | 'REG_EXPIRED' | 'NOT_FAMILY';

/** Label policy per pregnancy third and for lactating animals: ALLOWED | DEFER | CONTRAINDICATED | UNKNOWN. Display only; eligibility is decided elsewhere. */
export interface ReproSummary { early: string; mid: string; late: string; lactation: string }

export interface CoverageProduct {
  id: string; brandNameEn: string; brandNameBn: string; companyNameBn: string | null; strengthText: string | null;
  genericNameEn: string; dosageForm: string | null; verification: string; isActive: boolean; registrationExpired: boolean;
  /** true when registered for at least one group of the species family being viewed */
  coversFamily: boolean;
  repro?: ReproSummary | undefined;
}

/** Why a brand cannot be offered to the vet right now (empty = fully usable). */
export function brandIssues(p: Pick<CoverageProduct, 'verification' | 'isActive' | 'registrationExpired' | 'coversFamily'>): BrandIssue[] {
  const out: BrandIssue[] = [];
  if (p.verification !== 'VERIFIED') out.push('UNVERIFIED');
  if (!p.isActive) out.push('INACTIVE');
  if (p.registrationExpired) out.push('REG_EXPIRED');
  if (!p.coversFamily) out.push('NOT_FAMILY');
  return out;
}

export type CoverageStatus = 'READY' | 'WARN' | 'NOT_SET' | 'NO_BRANDS';

export interface CoverageEntry {
  productId: string; rank: number; brandNameEn: string; brandNameBn: string; companyNameBn: string | null; issues: BrandIssue[];
  repro?: ReproSummary;
}
export interface CoverageListInfo {
  id: string; isActive: boolean; effectiveFromKey: string | null; effectiveUntilKey: string | null; noteInternal: string | null;
  /** false when inactive or outside its date window today */
  current: boolean; entries: CoverageEntry[];
}
export interface CoverageComponent { genericKey: string; hasBrands: boolean; hasList: boolean }
export interface CoverageRow {
  genericKey: string; dosageForm: string; genericLabel: string;
  brandCount: number;            // brands of this ingredient+form registered for the family
  usableCount: number;           // of those, fully usable now
  status: CoverageStatus;
  /** products are usable but no list exists: the highest-value gap */
  gap: boolean;
  list: CoverageListInfo | null;
  /** only for combinations: whether the single-ingredient fallback lists exist */
  components: CoverageComponent[];
}
export interface CoverageKpi { total: number; ready: number; warn: number; notSet: number; noBrands: number; gaps: number }

export interface CoverageInput {
  products: readonly CoverageProduct[];
  lists: readonly (SponsorListRow & { id: string; noteInternal: string | null })[];
  speciesFamily: string;
  todayKey: string;
}

export function buildCoverage(input: CoverageInput): { rows: CoverageRow[]; kpi: CoverageKpi } {
  const { products, lists, speciesFamily, todayKey } = input;
  const familyLists = lists.filter((l) => l.speciesFamily === speciesFamily);
  const byId = new Map(products.map((p) => [p.id, p]));

  const groups = new Map<string, { label: string; form: string; key: string; items: CoverageProduct[] }>();
  for (const p of products) {
    if (!p.dosageForm) continue;
    const key = genericKeyOf(p.genericNameEn);
    if (!key) continue;
    const id = `${key}|${p.dosageForm}`;
    const g = groups.get(id) ?? { label: p.genericNameEn, form: p.dosageForm, key, items: [] };
    g.items.push(p);
    groups.set(id, g);
  }

  const keysWithBrands = new Set<string>();
  for (const g of groups.values()) if (g.items.some((p) => p.coversFamily)) keysWithBrands.add(g.key);
  const keysWithList = new Set(familyLists.filter((l) => l.entries.length > 0).map((l) => l.genericKey));

  const rows: CoverageRow[] = [];
  for (const g of groups.values()) {
    const forFamily = g.items.filter((p) => p.coversFamily);
    // A row only matters for this species family when at least one brand is registered for it, or a list was already made.
    const list = familyLists.find((l) => l.genericKey === g.key && l.dosageForm === g.form) ?? null;
    if (forFamily.length === 0 && !list) continue;

    const usableCount = forFamily.filter((p) => brandIssues(p).length === 0).length;
    const info: CoverageListInfo | null = list
      ? {
          id: list.id, isActive: list.isActive, effectiveFromKey: list.effectiveFromKey, effectiveUntilKey: list.effectiveUntilKey,
          noteInternal: list.noteInternal, current: listIsCurrent(list, todayKey),
          entries: [...list.entries].sort((a, b) => a.rank - b.rank).flatMap((e) => {
            const p = byId.get(e.productId);
            return p ? [{ productId: e.productId, rank: e.rank, brandNameEn: p.brandNameEn, brandNameBn: p.brandNameBn, companyNameBn: p.companyNameBn, issues: brandIssues(p), ...(p.repro ? { repro: p.repro } : {}) }] : [];
          }),
        }
      : null;

    let status: CoverageStatus;
    if (!info || info.entries.length === 0) status = forFamily.length === 0 ? 'NO_BRANDS' : 'NOT_SET';
    else if (!info.current || info.entries.some((e) => e.issues.length > 0)) status = 'WARN';
    else status = 'READY';

    const parts = g.key.split('+');
    const components: CoverageComponent[] = parts.length > 1
      ? parts.map((c) => ({ genericKey: c, hasBrands: keysWithBrands.has(c), hasList: keysWithList.has(c) }))
      : [];

    rows.push({
      genericKey: g.key, dosageForm: g.form, genericLabel: g.label, brandCount: forFamily.length, usableCount, status,
      gap: status === 'NOT_SET' && usableCount > 0, list: info, components,
    });
  }

  rows.sort((a, b) => a.genericKey.localeCompare(b.genericKey) || a.dosageForm.localeCompare(b.dosageForm));
  const kpi: CoverageKpi = {
    total: rows.length,
    ready: rows.filter((r) => r.status === 'READY').length,
    warn: rows.filter((r) => r.status === 'WARN').length,
    notSet: rows.filter((r) => r.status === 'NOT_SET').length,
    noBrands: rows.filter((r) => r.status === 'NO_BRANDS').length,
    gaps: rows.filter((r) => r.gap).length,
  };
  return { rows, kpi };
}
