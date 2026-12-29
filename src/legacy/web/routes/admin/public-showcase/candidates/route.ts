/**
 * GET /api/admin/public-showcase/candidates?type=&q=&category=&state=&page=&limit=&locale=
 *
 * Source records for one content type, each with the blocker codes that keep it off the
 * website. `state`: all | live | publishable | blocked | listed | unlisted.
 */
import { z } from 'zod';

import { requireAdminApiActor } from '@/lib/admin-auth/api-guard';
import { assertAdminCan } from '@/lib/admin-auth/permissions';
import { jsonError, jsonOk } from '@/lib/api-response';

import { showcaseCandidates } from '../../../../../../modules/public-showcase/public-showcase.admin.service.js';
import {
  showcaseStates,
  showcaseTypes,
} from '../../../../../../modules/public-showcase/public-showcase.rules.js';

const blankToUndefined = (value: string): string | undefined => (value.trim() === '' ? undefined : value.trim());

const querySchema = z
  .object({
    type: z.enum(showcaseTypes),
    locale: z.enum(['bn', 'en']).default('bn'),
    q: z.string().max(100).optional().transform((v) => (v === undefined ? undefined : blankToUndefined(v))),
    category: z.string().max(64).optional().transform((v) => (v === undefined ? undefined : blankToUndefined(v))),
    state: z.enum(showcaseStates).default('all'),
    page: z.coerce.number().int().min(1).max(2000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();

export const GET = async (request: Request): Promise<Response> => {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  const denied = assertAdminCan(auth.actor, 'showcase.view', request);
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid query parameters', 422, parsed.error.flatten());

  const { type, locale, page, limit, q, category, state } = parsed.data;
  try {
    const { items, total } = await showcaseCandidates(type, locale, {
      page,
      limit,
      state,
      q,
      category,
    });
    return jsonOk(
      {
        items,
        meta: {
          type,
          locale,
          page,
          limit,
          total,
          hasMore: page * limit < total,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load showcase candidates', 500);
  }
};
