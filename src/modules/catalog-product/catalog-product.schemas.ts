import { z } from 'zod';

import { sanitizeRich } from './sanitize-html.js';

const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optStr = (max: number) => z.string().trim().max(max).nullable().optional();
const money = z.number().min(0).max(10_000_000).nullable().optional();
const AUDIENCE = z.enum(['PET', 'VET', 'FARM']);
const STOCK = z.enum(['IN_STOCK', 'OUT_OF_STOCK', 'UNKNOWN']);
/** Formatted text (bold, lists, links): cleaned on the way in, empty becomes null */
const longText = z
  .string()
  .trim()
  .max(40_000)
  .nullable()
  .optional()
  .transform((v) => (v == null ? v : sanitizeRich(v) || null));
const CODE = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_.-]+$/, 'Letters, digits, _ . - only');

export const listQuerySchema = z.object({
  q: z.preprocess(blank, z.string().trim().max(100).optional()),
  /** active = on sale (not blocked, not archived); blocked = hidden from the store; archived = put away */
  status: z.preprocess(blank, z.enum(['active', 'blocked', 'archived', 'all']).optional()).default('active'),
  categoryId: z.preprocess(blank, z.string().trim().max(40).optional()),
  brandId: z.preprocess(blank, z.string().trim().max(40).optional()),
  audience: z.preprocess(blank, AUDIENCE.optional()),
  /** "1" = only products that still need a duplicate-match review */
  review: z.preprocess(blank, z.literal('1').optional()),
  /** "1" = only products with no category / no brand / no image */
  uncategorized: z.preprocess(blank, z.literal('1').optional()),
  noBrand: z.preprocess(blank, z.literal('1').optional()),
  noImage: z.preprocess(blank, z.literal('1').optional()),
  /** "1" = no source link with a price */
  noPrice: z.preprocess(blank, z.literal('1').optional()),
  /** "1" = content (clinical fields) not yet verified by a veterinarian */
  unverified: z.preprocess(blank, z.literal('1').optional()),
  stock: z.preprocess(blank, z.enum(['in', 'out']).optional()),
  site: z.preprocess(blank, z.string().trim().max(120).optional()),
  sort: z.preprocess(blank, z.enum(['name', 'newest', 'updated']).optional()).default('name'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListQuery = z.infer<typeof listQuerySchema>;
export function parseListQuery(sp: URLSearchParams) {
  return listQuerySchema.safeParse(Object.fromEntries(sp.entries()));
}

export const productCreateSchema = z.object({
  code: CODE.optional(),
  nameEn: z.string().trim().min(1).max(300),
  nameBn: optStr(300),
  brand: optStr(200),
  brandId: z.string().trim().min(1).nullable().optional(),
  manufacturer: optStr(200),
  categoryId: z.string().trim().min(1).nullable().optional(),
  audience: AUDIENCE.nullable().optional(),
  /** all categories of the product; categoryId (main one) is kept inside this list */
  categoryIds: z.array(z.string().trim().min(1)).max(30).optional(),
  description: longText,
  notes: z.string().trim().max(4000).nullable().optional(),
  shortDescription: longText,
  longDescription: longText,
  uses: longText,
  ingredients: longText,
  instructions: longText,
  warnings: longText,
  contraindications: longText,
  needsReview: z.boolean().optional(),
  isActive: z.boolean().optional(),
});
export type ProductCreate = z.infer<typeof productCreateSchema>;

export const productPatchSchema = productCreateSchema
  .omit({ code: true })
  .partial()
  .extend({ archived: z.boolean().optional(), contentVerified: z.boolean().optional() })
  .refine((o) => Object.keys(o).length > 0, 'Nothing to update');
export type ProductPatch = z.infer<typeof productPatchSchema>;

export const variantInputSchema = z.object({
  code: CODE.optional(),
  name: z.string().trim().min(1).max(300),
  sku: optStr(80),
  packSize: optStr(60),
  packUnit: optStr(24),
  strength: optStr(120),
  sellPriceBdt: money,
  stockStatus: STOCK.nullable().optional(),
  isActive: z.boolean().optional(),
});
export type VariantInput = z.infer<typeof variantInputSchema>;
export const variantPatchSchema = variantInputSchema.omit({ code: true }).partial().refine((o) => Object.keys(o).length > 0, 'Nothing to update');

export const sourceInputSchema = z.object({
  siteName: z.string().trim().min(1).max(120),
  url: z.string().trim().url().max(600),
  sourceProductId: optStr(120),
  variantId: z.string().trim().min(1).nullable().optional(),
  priceBdt: money,
  origPriceBdt: money,
  availability: optStr(40),
  isActive: z.boolean().optional(),
});
export type SourceInput = z.infer<typeof sourceInputSchema>;
export const sourcePatchSchema = sourceInputSchema.partial().refine((o) => Object.keys(o).length > 0, 'Nothing to update');

export const imageInputSchema = z.object({
  sourceUrl: z.string().trim().url().max(1000),
  variantId: z.string().trim().min(1).nullable().optional(),
});
export type ImageInput = z.infer<typeof imageInputSchema>;
export const imagePatchSchema = z
  .object({
    sourceUrl: z.string().trim().url().max(1000).optional(),
    variantId: z.string().trim().min(1).nullable().optional(),
    isCover: z.boolean().optional(),
  })
  .refine((o) => Object.keys(o).length > 0, 'Nothing to update');
export const imageReorderSchema = z.object({ ids: z.array(z.string().trim().min(1)).min(1).max(500) });

export const categoryInputSchema = z.object({
  code: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, - and _ only'),
  nameEn: z.string().trim().min(1).max(160),
  nameBn: optStr(160),
  parentId: z.string().trim().min(1).nullable().optional(),
  scope: z.enum(['PET', 'FARM', 'VET']).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
  isActive: z.boolean().optional(),
});
export type CategoryInput = z.infer<typeof categoryInputSchema>;
export const categoryPatchSchema = categoryInputSchema.omit({ code: true }).partial().refine((o) => Object.keys(o).length > 0, 'Nothing to update');

// Import rows use the same field names as the catalogue JSON and the CSV template.
export const importProductSchema = z.object({
  code: CODE,
  nameEn: z.string().trim().min(1).max(300),
  nameBn: optStr(300),
  brand: optStr(200),
  manufacturer: optStr(200),
  categoryCode: z.string().trim().max(64).nullable().optional(),
  audience: AUDIENCE.nullable().optional(),
  description: z.string().trim().max(8000).nullable().optional(),
  variants: z
    .array(
      z.object({
        code: CODE.optional(),
        name: z.string().trim().min(1).max(300),
        sku: optStr(80),
        packSize: optStr(60),
        packUnit: optStr(24),
        strength: optStr(120),
        sellPriceBdt: money,
      }),
    )
    .max(200)
    .optional(),
  sources: z
    .array(
      z.object({
        siteName: z.string().trim().min(1).max(120),
        url: z.string().trim().url().max(600),
        sourceProductId: optStr(120),
        variantCode: z.string().trim().max(64).nullable().optional(),
        priceBdt: money,
        origPriceBdt: money,
        availability: optStr(40),
      }),
    )
    .max(200)
    .optional(),
  images: z
    .array(z.object({ sourceUrl: z.string().trim().url().max(1000), variantCode: z.string().trim().max(64).nullable().optional() }))
    .max(200)
    .optional(),
});
export type ImportProduct = z.infer<typeof importProductSchema>;
export const importBodySchema = z.object({
  dryRun: z.boolean().default(true),
  products: z.array(importProductSchema).min(1).max(500),
});
export const importCsvBodySchema = z.object({
  dryRun: z.boolean().default(true),
  csv: z.string().min(1).max(5_000_000),
});

export const suggestQuerySchema = z.object({ q: z.string().trim().min(1).max(100) });

export const bulkBodySchema = z
  .object({
    ids: z.array(z.string().trim().min(1)).min(1).max(500),
    action: z.enum(['block', 'unblock', 'archive', 'restore', 'setCategory', 'setBrand', 'reviewDone']),
    /** setCategory: the category (null = clear). setBrand: the brand (null = clear). */
    categoryId: z.string().trim().min(1).nullable().optional(),
    brandId: z.string().trim().min(1).nullable().optional(),
  })
  .refine((b) => b.action !== 'setCategory' || b.categoryId !== undefined, { message: 'categoryId is required', path: ['categoryId'] })
  .refine((b) => b.action !== 'setBrand' || b.brandId !== undefined, { message: 'brandId is required', path: ['brandId'] });
export type BulkBody = z.infer<typeof bulkBodySchema>;

export const auditQuerySchema = z.object({
  entity: z.preprocess(blank, z.enum(['PRODUCT', 'VARIANT', 'SOURCE', 'IMAGE', 'CATEGORY', 'IMPORT']).optional()),
  action: z.preprocess(blank, z.enum(['CREATE', 'UPDATE', 'DELETE', 'PRICE', 'IMPORT']).optional()),
  productId: z.preprocess(blank, z.string().trim().max(40).optional()),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;
