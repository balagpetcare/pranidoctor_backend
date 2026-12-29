import { z } from 'zod';

import {
  HUB_CATEGORY_KEYS,
  PROVIDER_KINDS,
  PROVIDER_SORTS,
  SEARCH_RADII_KM,
  SEARCH_SORTS,
  SPECIES_GROUPS,
  type ProviderKindName,
} from './discovery.types.js';

/** cuid / seeded ids only — rejects anything that could be abused as a path or SQL fragment. */
export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{6,64}$/, 'Invalid id');

const boolFlag = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

export const hubQuerySchema = z
  .object({
    areaId: idSchema.optional(),
  })
  .strict();

export const providerListQuerySchema = z
  .object({
    category: z.enum(HUB_CATEGORY_KEYS).optional(),
    kind: z.enum(PROVIDER_KINDS).optional(),
    areaId: idSchema.optional(),
    online: boolFlag.optional(),
    homeVisit: boolFlag.optional(),
    emergency: boolFlag.optional(),
    sort: z.enum(PROVIDER_SORTS).default('recommended'),
    page: z.coerce.number().int().min(1).max(20).default(1),
    limit: z.coerce.number().int().min(1).max(30).default(15),
  })
  .strict()
  .refine((q) => q.category !== undefined || q.kind !== undefined, {
    message: 'category or kind is required',
    path: ['category'],
  });

export const nearbyQuerySchema = z
  .object({
    lat: z.coerce.number().finite().min(-90).max(90),
    lng: z.coerce.number().finite().min(-180).max(180),
    // 30 km is product minimum. Larger values are allowed for explicit searches.
    radiusKm: z.coerce.number().finite().min(30).max(100).default(30),
    north: z.coerce.number().finite().min(-90).max(90).optional(),
    south: z.coerce.number().finite().min(-90).max(90).optional(),
    east: z.coerce.number().finite().min(-180).max(180).optional(),
    west: z.coerce.number().finite().min(-180).max(180).optional(),
    category: z.enum(HUB_CATEGORY_KEYS).optional(),
    kind: z.enum(PROVIDER_KINDS).optional(),
    areaId: idSchema.optional(),
    page: z.coerce.number().int().min(1).max(20).default(1),
    limit: z.coerce.number().int().min(1).max(30).default(15),
  })
  .strict()
  .refine((q) => q.category !== undefined || q.kind !== undefined, { message: 'category or kind is required', path: ['category'] })
  .refine((q) => !(q.lat === 0 && q.lng === 0), { message: 'Invalid coordinates', path: ['lat'] })
  .refine((q) => {
    const bounds = [q.north, q.south, q.east, q.west];
    if (bounds.every((value) => value === undefined)) return true;
    if (bounds.some((value) => value === undefined)) return false;
    return q.north! > q.south! && q.north! - q.south! <= 4 && q.east! - q.west! <= 6;
  }, { message: 'Invalid or oversized viewport bounds', path: ['north'] });

const kindList = z
  .string()
  .max(60)
  .default('DOCTOR')
  .transform((value, ctx): ProviderKindName[] => {
    const parsed = z.array(z.enum(PROVIDER_KINDS)).min(1).safeParse(value.split(','));
    if (!parsed.success) {
      ctx.addIssue({ code: 'custom', message: 'Unknown provider kind' });
      return z.NEVER;
    }
    return [...new Set(parsed.data)];
  });
const money = z.coerce.number().finite().min(0).max(1_000_000);

/** The full directory search. Every filter runs in the database, so the page size never grows. */
export const providerSearchQuerySchema = z
  .object({
    kinds: kindList,
    kind: z.enum(PROVIDER_KINDS).optional(),
    q: z.string().trim().min(1).max(80).optional(),
    areaId: idSchema.optional(),
    lat: z.coerce.number().finite().min(-90).max(90).optional(),
    lng: z.coerce.number().finite().min(-180).max(180).optional(),
    radiusKm: z.coerce
      .number()
      .refine((n) => (SEARCH_RADII_KM as readonly number[]).includes(n), 'Unsupported radius')
      .optional(),
    species: z.enum(SPECIES_GROUPS).optional(),
    serviceCategoryId: idSchema.optional(),
    homeVisit: boolFlag.optional(),
    emergency: boolFlag.optional(),
    onlineConsultation: boolFlag.optional(),
    availableNow: boolFlag.optional(),
    minRating: z.coerce.number().min(0).max(5).optional(),
    minExperience: z.coerce.number().int().min(0).max(60).optional(),
    minFee: money.optional(),
    maxFee: money.optional(),
    sort: z.enum(SEARCH_SORTS).default('recommended'),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    // 0 = counts only, for the live number on the filter page.
    limit: z.coerce.number().int().min(0).max(30).default(20),
  })
  .strict()
  .refine((q) => (q.lat === undefined) === (q.lng === undefined), {
    message: 'lat and lng go together',
    path: ['lat'],
  })
  .refine((q) => q.radiusKm === undefined || q.lat !== undefined, {
    message: 'radiusKm needs a position',
    path: ['radiusKm'],
  })
  .refine((q) => q.kind === undefined || q.kinds.includes(q.kind), {
    message: 'kind must be one of kinds',
    path: ['kind'],
  });
export type ProviderSearchQuery = z.infer<typeof providerSearchQuerySchema>;

export const providerParamsSchema = z
  .object({
    kind: z.enum(PROVIDER_KINDS),
    id: idSchema,
  })
  .strict();

export const providerDetailQuerySchema = z.object({ areaId: idSchema.optional() }).strict();

export const presenceBodySchema = z
  .object({
    online: z.boolean(),
  })
  .strict();

export type NearbyQuery = z.infer<typeof nearbyQuerySchema>;

export type HubQuery = z.infer<typeof hubQuerySchema>;
export type ProviderListQuery = z.infer<typeof providerListQuerySchema>;
export type PresenceBody = z.infer<typeof presenceBodySchema>;
