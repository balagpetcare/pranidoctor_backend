import type { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';

import { guideCategories, listPublicItems, publicTypes, type PublicType } from './public-showcase.repository.js';
import { loadPublicBullDossier, readPublicBullMedia } from './public-bull-dossier.js';
import { listProviderReviews, providerKindSchema, reviewsQuerySchema } from './public-showcase.reviews.js';
import { NotFoundError, ValidationError } from '../../shared/errors/index.js';
import { BaseModule } from '../../shared/module/base-module.js';
import type { ModuleMetadata } from '../../shared/module/module.types.js';
import { rateLimitSearch, whenRateLimitAvailable } from '../../shared/security/index.js';

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
const paging = {
  locale: z.enum(['bn', 'en']).default('bn'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(15),
};
export const publicListSchema = z.object({
  ...paging, category: identifier.optional(), areaId: identifier.optional(),
}).strict();
const detailSchema = z.object({ locale: paging.locale }).strict();
export const publicSearchSchema = z.object({
  ...paging,
  q: z.string().trim().min(2).max(100),
  types: z.string().optional().transform((value, ctx): PublicType[] => {
    if (value === undefined) return [...publicTypes];
    const parts = value.split(',');
    if (!parts.length || parts.some((part) => !publicTypes.includes(part as PublicType))) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid types' });
      return z.NEVER;
    }
    return [...new Set(parts)] as PublicType[];
  }),
  areaId: identifier.optional(),
  providerKind: z.enum(['DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER']).optional(),
}).strict();

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new ValidationError('VALIDATION_FAILED', 'Invalid request');
  return result.data as z.infer<S>;
}

function handler(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res).catch(next);
  };
}

function publicResponse(res: Response, data: unknown, meta?: unknown): void {
  res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
  res.json({ success: true, data, ...(meta ? { meta } : {}) });
}

function configureRoutes(router: Router): void {
  const limited = whenRateLimitAvailable(rateLimitSearch);
  const list = (type: PublicType): ReturnType<typeof handler> => handler(async (req, res) => {
    const query = parse(publicListSchema, req.query);
    const { items, total } = await listPublicItems({ ...query, types: [type] });
    publicResponse(res, items, { page: query.page, limit: query.limit, total, hasMore: query.page * query.limit < total });
  });
  const detail = (type: PublicType, param: string): ReturnType<typeof handler> => handler(async (req, res) => {
    const id = parse(identifier, req.params[param]);
    const { locale } = parse(detailSchema, req.query);
    const { items } = await listPublicItems({ locale, types: [type], id, page: 1, limit: 1 });
    if (!items[0]) throw new NotFoundError('PUBLIC_ITEM_NOT_FOUND', 'Resource not found');
    publicResponse(res, items[0]);
  });
  router.get('/guides', limited, list('guide'));
  router.get('/guides/categories', limited, handler(async (req, res) => {
    const { locale } = parse(detailSchema, req.query);
    publicResponse(res, await guideCategories(locale));
  }));
  router.get('/guides/:slug', limited, detail('guide', 'slug'));
  router.get('/bull-stations', limited, list('station'));
  router.get('/bull-stations/:id/bulls', limited, handler(async (req, res) => {
    const stationId = parse(identifier, req.params['id']);
    const query = parse(publicListSchema, req.query);
    const station = await listPublicItems({ locale: query.locale, types: ['station'], id: stationId, page: 1, limit: 1 });
    if (!station.items[0]) throw new NotFoundError('PUBLIC_ITEM_NOT_FOUND', 'Resource not found');
    const { items, total } = await listPublicItems({ ...query, types: ['bull'], stationId });
    publicResponse(res, items, { page: query.page, limit: query.limit, total, hasMore: query.page * query.limit < total });
  }));
  router.get('/bull-stations/:id', limited, detail('station', 'id'));
  router.get('/bulls/:id', limited, detail('bull', 'id'));
  router.get('/bulls/:id/dossier', limited, handler(async (req, res) => {
    const id = parse(identifier, req.params['id']);
    const { locale } = parse(detailSchema, req.query);
    const dossier = await loadPublicBullDossier(id, locale);
    if (!dossier) throw new NotFoundError('PUBLIC_ITEM_NOT_FOUND', 'Resource not found');
    publicResponse(res, dossier);
  }));
  // Not behind the search limiter: one dossier page pulls a dozen images at once.
  router.get('/bulls/:id/media/:fileId', handler(async (req, res) => {
    const id = parse(identifier, req.params['id']);
    const fileId = parse(identifier, req.params['fileId']);
    const { locale } = parse(detailSchema, req.query);
    const file = await readPublicBullMedia(id, fileId, locale);
    if (typeof file === 'string') throw new NotFoundError('PUBLIC_ITEM_NOT_FOUND', 'Resource not found');
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Length', String(file.body.length));
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(file.body);
  }));
  router.get('/products', limited, list('product'));
  router.get('/products/:id', limited, detail('product', 'id'));
  router.get('/providers/:kind/:id/reviews', limited, handler(async (req, res) => {
    const kind = parse(providerKindSchema, req.params['kind']);
    const providerId = parse(identifier, req.params['id']);
    const query = parse(reviewsQuerySchema, req.query);
    const { items, total } = await listProviderReviews(kind, providerId, query);
    publicResponse(res, items, { page: query.page, limit: query.limit, total, hasMore: query.page * query.limit < total });
  }));
  router.get('/search', limited, handler(async (req, res) => {
    const query = parse(publicSearchSchema, req.query);
    const { items, total } = await listPublicItems(query);
    publicResponse(res, items, { page: query.page, limit: query.limit, total, hasMore: query.page * query.limit < total });
  }));
}

export class PublicShowcaseModule extends BaseModule {
  get metadata(): ModuleMetadata {
    return { name: 'public', version: '1.0.0', dependencies: [], description: 'Anonymous public showcase' };
  }
  protected registerServices(): void {}
  protected configureRoutes(): void { configureRoutes(this.router); }
}

export function createPublicShowcaseModule(): PublicShowcaseModule {
  return new PublicShowcaseModule();
}
