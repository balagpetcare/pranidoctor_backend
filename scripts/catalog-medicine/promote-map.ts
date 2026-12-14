/** Pure mapping: CatalogStagingMedicine.payload → live CatalogMedicine* rows. No database access here. */

export type StagedMedicinePayload = {
  code: string;
  brand_name: string;
  display_name?: string | null;
  generic_name?: string | null;
  generic_code?: string | null;
  manufacturer?: string | null;
  dosage_form?: string | null;
  category_code?: string | null;
  audience?: string | null;
  origin_tag?: string | null;
  species_hint?: string[] | null;
  source?: string | null;
  source_ref?: string | null;
  notes?: string | null;
  variants?: Array<{
    code: string;
    name?: string | null;
    strength?: string | null;
    pack_size?: string | number | null;
    pack_unit?: string | null;
    sku?: string | null;
    price_ref_bdt?: number | null;
    price_sell_bdt?: number | null;
    stock_status?: string | null;
    listing?: unknown;
    images?: unknown;
  }>;
};

export type GenericRow = { code: string; name: string };
export type MedicineRow = {
  code: string;
  brandName: string;
  displayName: string;
  genericCode: string | null;
  manufacturer: string | null;
  dosageForm: string | null;
  categoryCode: string | null;
  audience: string | null;
  originTag: string | null;
  speciesHint: string[];
  source: string | null;
  sourceRef: string | null;
  notes: string | null;
};
export type VariantRow = {
  code: string;
  medicineCode: string;
  name: string;
  strength: string | null;
  packSize: string | null;
  packUnit: string | null;
  sku: string | null;
  priceRefBdt: number | null;
  priceSellBdt: number | null;
  stockStatus: string | null;
  listing: unknown;
  images: unknown;
};

const clamp = (v: unknown, n: number): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, n) : null;
};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function mapMedicine(p: StagedMedicinePayload): {
  generic: GenericRow | null;
  medicine: MedicineRow;
  variants: VariantRow[];
} {
  const gcode = clamp(p.generic_code, 64);
  const gname = clamp(p.generic_name, 400);
  const brand = clamp(p.brand_name, 300) ?? p.code;
  return {
    generic: gcode && gname ? { code: gcode, name: gname } : null,
    medicine: {
      code: p.code.slice(0, 64),
      brandName: brand,
      displayName: clamp(p.display_name, 400) ?? brand,
      genericCode: gcode && gname ? gcode : null,
      manufacturer: clamp(p.manufacturer, 200),
      dosageForm: clamp(p.dosage_form, 80),
      categoryCode: clamp(p.category_code, 64),
      audience: clamp(p.audience, 16),
      originTag: clamp(p.origin_tag, 24),
      speciesHint: Array.isArray(p.species_hint) ? p.species_hint.map(String) : [],
      source: clamp(p.source, 32),
      sourceRef: clamp(p.source_ref, 500),
      notes: clamp(p.notes, 4000),
    },
    variants: (p.variants ?? []).map((v) => ({
      code: v.code.slice(0, 64),
      medicineCode: p.code.slice(0, 64),
      name: clamp(v.name, 400) ?? brand,
      strength: clamp(v.strength, 120),
      packSize: clamp(v.pack_size, 60),
      packUnit: clamp(v.pack_unit, 24),
      sku: clamp(v.sku, 80),
      priceRefBdt: num(v.price_ref_bdt),
      priceSellBdt: num(v.price_sell_bdt),
      stockStatus: clamp(v.stock_status, 24),
      listing: v.listing ?? null,
      images: Array.isArray(v.images) && v.images.length ? v.images : null,
    })),
  };
}
