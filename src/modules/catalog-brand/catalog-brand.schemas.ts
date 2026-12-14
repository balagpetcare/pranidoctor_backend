import { z } from 'zod';

const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optStr = (max: number) => z.string().trim().max(max).nullable().optional();

export const brandListQuerySchema = z.object({
  q: z.preprocess(blank, z.string().trim().max(100).optional()),
  status: z.preprocess(blank, z.enum(['active', 'hidden', 'all']).optional()).default('all'),
  sort: z.preprocess(blank, z.enum(['name', 'products']).optional()).default('name'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type BrandListQuery = z.infer<typeof brandListQuerySchema>;

export const brandCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  nameBn: optStr(200),
  website: optStr(300),
  logoUrl: z.string().trim().url().max(1000).nullable().optional(),
  notes: optStr(1000),
  isActive: z.boolean().optional(),
});
export type BrandCreate = z.infer<typeof brandCreateSchema>;
export const brandPatchSchema = brandCreateSchema.partial().refine((o) => Object.keys(o).length > 0, 'Nothing to update');
export type BrandPatch = z.infer<typeof brandPatchSchema>;

export const brandMergeSchema = z
  .object({ sourceId: z.string().trim().min(1), targetId: z.string().trim().min(1) })
  .refine((o) => o.sourceId !== o.targetId, 'Choose two different brands');
