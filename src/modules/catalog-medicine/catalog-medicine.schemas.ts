import { z } from 'zod';

const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

export const REVIEW_STATUSES = ['ACTIVE', 'DRAFT', 'POSTPONED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
const reviewStatus = z.enum(REVIEW_STATUSES);

export const listQuerySchema = z.object({
  q: z.preprocess(blank, z.string().trim().max(100).optional()),
  origin: z.preprocess(blank, z.enum(['HUMAN_ORIGIN', 'VET_SOURCE']).optional()),
  category: z.preprocess(blank, z.string().trim().max(64).optional()),
  dosageForm: z.preprocess(blank, z.string().trim().max(80).optional()),
  genericId: z.preprocess(blank, z.string().trim().max(40).optional()),
  companyId: z.preprocess(blank, z.string().trim().max(40).optional()),
  refStatus: z.preprocess(blank, z.enum(['PENDING', 'FOUND', 'PARTIAL', 'NOT_FOUND', 'ERROR']).optional()),
  reviewStatus: z.preprocess(blank, reviewStatus.optional()),
  sort: z.preprocess(blank, z.enum(['name', 'newest']).optional()).default('name'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export function parseListQuery(sp: URLSearchParams) {
  return listQuerySchema.safeParse(Object.fromEntries(sp.entries()));
}

const days = z.number().int().min(0).max(365).nullable();
const optionalText = (max: number) => z.string().trim().max(max).nullable();
const isoDate = z.string().datetime().nullable();

/** Doctor-owned clinical values (on a generic = default for every brand; on a medicine = this brand only). At least one field. */
export const genericPatchSchema = z
  .object({
    withdrawalMilkDays: days.optional(),
    withdrawalMeatDays: days.optional(),
    prescriptionRequired: z.boolean().nullable().optional(),
    doctorNotes: z.string().trim().max(4000).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });
export const medicinePatchSchema = genericPatchSchema;
export type GenericPatch = z.infer<typeof genericPatchSchema>;

/** Editing a generic from its own page: the clinical values plus the name (the code never changes). */
export const genericUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(400).optional(),
    withdrawalMilkDays: days.optional(),
    withdrawalMeatDays: days.optional(),
    prescriptionRequired: z.boolean().nullable().optional(),
    doctorNotes: z.string().trim().max(4000).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });
export type GenericUpdate = z.infer<typeof genericUpdateSchema>;

/** New medicine (brand). Saved as a draft unless the admin chooses otherwise. */
export const medicineCreateSchema = z
  .object({
    brandName: z.string().trim().min(1).max(300),
    displayName: z.string().trim().min(1).max(400).nullable().optional(),
    genericId: z.string().trim().min(1).max(40).nullable().optional(),
    companyId: z.string().trim().min(1).max(40).nullable().optional(),
    dosageForm: optionalText(80).optional(),
    categoryCode: optionalText(64).optional(),
    originTag: z.enum(['HUMAN_ORIGIN', 'VET_SOURCE']).nullable().optional(),
    speciesHint: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
    reviewStatus: reviewStatus.default('DRAFT'),
    postponedUntil: isoDate.optional(),
    reviewNote: optionalText(1000).optional(),
  })
  .strict();
export type MedicineCreate = z.infer<typeof medicineCreateSchema>;

/** Editable identity fields of an existing medicine. At least one field. */
export const medicineDetailsPatchSchema = medicineCreateSchema
  .omit({ reviewStatus: true, postponedUntil: true, reviewNote: true })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });
export type MedicineDetailsPatch = z.infer<typeof medicineDetailsPatchSchema>;

/** Workflow change: activate, move to draft, or postpone (optionally until a date, with a reason). */
export const statusSchema = z
  .object({
    reviewStatus,
    postponedUntil: isoDate.optional(),
    reviewNote: optionalText(1000).optional(),
  })
  .strict();
export type StatusPatch = z.infer<typeof statusSchema>;

export const genericListQuerySchema = z.object({
  q: z.preprocess(blank, z.string().trim().max(100).optional()),
  /** Kept for the small pickers; `pageSize` wins when both are sent. */
  limit: z.coerce.number().int().min(1).max(200).default(50),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.preprocess(blank, z.coerce.number().int().min(1).max(200).optional()),
  sort: z.preprocess(blank, z.enum(['name', 'brands', 'updated']).optional()).default('name'),
  dir: z.preprocess(blank, z.enum(['asc', 'desc']).optional()),
  refStatus: z.preprocess(blank, z.enum(['PENDING', 'FOUND', 'PARTIAL', 'NOT_FOUND', 'ERROR']).optional()),
  usage: z.preprocess(blank, z.enum(['used', 'unused']).optional()),
  kind: z.preprocess(blank, z.enum(['single', 'combo']).optional()),
  clinical: z.preprocess(blank, z.enum(['set', 'unset']).optional()),
  origin: z.preprocess(blank, z.enum(['HUMAN_ORIGIN', 'VET_SOURCE']).optional()),
});
export type GenericListQuery = z.infer<typeof genericListQuerySchema>;

export const genericCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(400),
    withdrawalMilkDays: days.optional(),
    withdrawalMeatDays: days.optional(),
    prescriptionRequired: z.boolean().nullable().optional(),
    doctorNotes: optionalText(4000).optional(),
  })
  .strict();
export type GenericCreate = z.infer<typeof genericCreateSchema>;

export const companyListQuerySchema = z.object({
  q: z.preprocess(blank, z.string().trim().max(100).optional()),
  status: z.preprocess(blank, z.enum(['active', 'inactive']).optional()),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.preprocess(blank, z.coerce.number().int().min(1).max(200).optional()),
  sort: z.preprocess(blank, z.enum(['name', 'medicines', 'country', 'updated']).optional()).default('name'),
  dir: z.preprocess(blank, z.enum(['asc', 'desc']).optional()),
  country: z.preprocess(blank, z.string().trim().max(80).optional()),
  usage: z.preprocess(blank, z.enum(['with', 'without']).optional()),
});
export type CompanyListQuery = z.infer<typeof companyListQuerySchema>;

export const companyBulkSchema = z
  .object({
    ids: z.array(z.string().trim().min(1).max(40)).min(1).max(200),
    action: z.enum(['activate', 'deactivate']),
  })
  .strict();
export type CompanyBulk = z.infer<typeof companyBulkSchema>;

export const companyCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    country: optionalText(80).optional(),
    contact: optionalText(200).optional(),
    notes: optionalText(4000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export type CompanyCreate = z.infer<typeof companyCreateSchema>;

export const companyPatchSchema = companyCreateSchema.partial().strict().refine((v) => Object.keys(v).length > 0, {
  message: 'No fields to update',
});
export type CompanyPatch = z.infer<typeof companyPatchSchema>;
