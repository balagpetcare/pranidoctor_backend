/**
 * Pure mapping from the two catalog import JSON files to staging rows.
 * No database or project imports here, so it can be unit-tested and reused by the import script.
 *
 * Column lengths mirror the CatalogStaging* models in prisma/schema.prisma. Values longer than a column are
 * clamped (and counted in `stats.clamped`); the full, untrimmed record always stays in `payload`.
 */
import { createHash } from 'node:crypto';

export type Kind = 'PRODUCTS' | 'MEDICINES';

export type Stats = { clamped: Record<string, number> };

type Json = Record<string, unknown>;

export const sha256 = (buf: Buffer | string): string => createHash('sha256').update(buf).digest('hex');

export function clamp(stats: Stats, field: string, value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value);
  if (s === '') return null;
  if (s.length <= max) return s;
  stats.clamped[field] = (stats.clamped[field] ?? 0) + 1;
  return s.slice(0, max);
}

const req = (stats: Stats, field: string, value: unknown, max: number): string => clamp(stats, field, value, max) ?? '';

export type CategoryRow = { code: string; parentCode: string | null; nameBn: string; nameEn: string; scope: string | null };

export type ProductRow = {
  code: string;
  nameEn: string;
  categoryCode: string | null;
  audience: string | null;
  source: string | null;
  reviewFlag: string | null;
  variantCount: number;
  listingCount: number;
  payload: Json;
};

export type MedicineRow = {
  code: string;
  brandName: string;
  genericCode: string | null;
  genericName: string | null;
  manufacturer: string | null;
  dosageForm: string | null;
  categoryCode: string | null;
  audience: string | null;
  originTag: string | null;
  reviewFlag: string | null;
  variantCount: number;
  payload: Json;
};

export type Mapped<R> = {
  kind: Kind;
  version: string | null;
  generatedAt: string | null;
  recordCount: number;
  meta: Json;
  categories: CategoryRow[];
  rows: R[];
};

function mapCategories(stats: Stats, list: unknown): CategoryRow[] {
  return ((list as Json[] | undefined) ?? []).map((c) => ({
    code: req(stats, 'category.code', c.code, 64),
    parentCode: clamp(stats, 'category.parentCode', c.parent_code, 64),
    nameBn: req(stats, 'category.nameBn', c.name_bn, 200),
    nameEn: req(stats, 'category.nameEn', c.name_en, 200),
    scope: clamp(stats, 'category.scope', c.scope, 16),
  }));
}

export function mapProductsFile(doc: Json, stats: Stats): Mapped<ProductRow> {
  const meta = (doc._meta ?? {}) as Json;
  const rows = ((doc.products as Json[] | undefined) ?? []).map((p): ProductRow => {
    const variants = (p.variants as Json[] | undefined) ?? [];
    const listingCount = variants.reduce((n, v) => n + ((v.listings as unknown[] | undefined)?.length ?? (v.listing ? 1 : 0)), 0);
    const flag = (p.review_flag as string | null) ?? (variants.map((v) => v.review_flag as string | undefined).find(Boolean) ?? null);
    return {
      code: req(stats, 'product.code', p.code, 64),
      nameEn: req(stats, 'product.nameEn', p.name_en, 300),
      categoryCode: clamp(stats, 'product.categoryCode', p.category_code, 64),
      audience: clamp(stats, 'product.audience', p.audience, 16),
      source: clamp(stats, 'product.source', p.source, 32),
      reviewFlag: clamp(stats, 'product.reviewFlag', flag, 40),
      variantCount: variants.length,
      listingCount,
      payload: p,
    };
  });
  return {
    kind: 'PRODUCTS',
    version: clamp(stats, 'batch.version', meta.version, 16),
    generatedAt: clamp(stats, 'batch.generatedAt', meta.generated_at, 32),
    recordCount: rows.length,
    meta,
    categories: mapCategories(stats, doc.categories),
    rows,
  };
}

export function mapMedicinesFile(doc: Json, stats: Stats): Mapped<MedicineRow> {
  const meta = { ...((doc._meta ?? {}) as Json), generics: doc.generics ?? [] };
  const rows = ((doc.medicines as Json[] | undefined) ?? []).map((m): MedicineRow => ({
    code: req(stats, 'medicine.code', m.code, 64),
    brandName: req(stats, 'medicine.brandName', m.brand_name ?? m.display_name, 300),
    genericCode: clamp(stats, 'medicine.genericCode', m.generic_code, 64),
    genericName: clamp(stats, 'medicine.genericName', m.generic_name, 400),
    manufacturer: clamp(stats, 'medicine.manufacturer', m.manufacturer, 200),
    dosageForm: clamp(stats, 'medicine.dosageForm', m.dosage_form, 80),
    categoryCode: clamp(stats, 'medicine.categoryCode', m.category_code, 64),
    audience: clamp(stats, 'medicine.audience', m.audience, 16),
    originTag: clamp(stats, 'medicine.originTag', m.origin_tag, 24),
    reviewFlag: clamp(stats, 'medicine.reviewFlag', m.review_flag, 40),
    variantCount: ((m.variants as unknown[] | undefined) ?? []).length,
    payload: m,
  }));
  return {
    kind: 'MEDICINES',
    version: clamp(stats, 'batch.version', (meta as Json).version, 16),
    generatedAt: clamp(stats, 'batch.generatedAt', (meta as Json).generated_at, 32),
    recordCount: rows.length,
    meta,
    categories: mapCategories(stats, doc.categories),
    rows,
  };
}

/** Problems that must stop the import (duplicate codes, empty required fields). */
export function validateMapped(m: Mapped<{ code: string }>): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const r of m.rows) {
    if (!r.code) errors.push('row without code');
    else if (seen.has(r.code)) errors.push(`duplicate code ${r.code}`);
    seen.add(r.code);
  }
  const cats = new Set<string>();
  for (const c of m.categories) {
    if (!c.code) errors.push('category without code');
    else if (cats.has(c.code)) errors.push(`duplicate category ${c.code}`);
    cats.add(c.code);
  }
  for (const c of m.categories) if (c.parentCode && !cats.has(c.parentCode)) errors.push(`category ${c.code}: unknown parent ${c.parentCode}`);
  for (const r of m.rows as Array<{ code: string; categoryCode?: string | null }>) {
    if (r.categoryCode && !cats.has(r.categoryCode)) errors.push(`${r.code}: unknown category ${r.categoryCode}`);
  }
  return errors.slice(0, 50);
}
