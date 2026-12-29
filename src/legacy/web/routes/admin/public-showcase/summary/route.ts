/**
 * GET /api/admin/public-showcase/summary?locale=bn|en
 *
 * Per content type: how many source records exist, how many are already live on the
 * website, how many one click could publish, how many are blocked and by what.
 */
import { z } from 'zod';

import { requireAdminApiActor } from '@/lib/admin-auth/api-guard';
import { assertAdminCan } from '@/lib/admin-auth/permissions';
import { jsonError, jsonOk } from '@/lib/api-response';

import { categoryOptions } from '../../../../../../modules/public-showcase/public-showcase.admin.repository.js';
import { showcaseSummary } from '../../../../../../modules/public-showcase/public-showcase.admin.service.js';
import {
  showcaseStates,
  showcaseTypes,
} from '../../../../../../modules/public-showcase/public-showcase.rules.js';
import { getPrisma } from '../../../../../../shared/database/prisma.js';

const querySchema = z
  .object({ locale: z.enum(['bn', 'en']).default('bn') })
  .strict();

export const GET = async (request: Request): Promise<Response> => {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  const denied = assertAdminCan(auth.actor, 'showcase.view', request);
  if (denied) return denied;

  const url = new URL(request.url);
  const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid query parameters', 422);

  const { locale } = parsed.data;
  const db = getPrisma();
  try {
    const [summary, categories] = await Promise.all([
      showcaseSummary(locale),
      Promise.all(showcaseTypes.map(async (type) => [type, await categoryOptions(db, type)] as const)),
    ]);
    return jsonOk(
      {
        locale,
        types: summary.types,
        categories: Object.fromEntries(categories),
        states: showcaseStates,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return jsonError('DATABASE_ERROR', 'Failed to load the showcase summary', 500);
  }
};
