/**
 * POST /api/admin/public-showcase/publish
 * Body: { type, ids[], action?: 'publish'|'unpublish', locale?, authorDisplayName?, reviewerDisplayName? }
 *
 * Publishes (or withdraws) explicit `Public*Listing` rows. Publishing is refused — 409 with
 * the blocking codes — whenever the public projection would not render the record, and the
 * whole batch is re-verified inside the transaction and rolled back if it disagrees.
 */
import { z } from 'zod';

import { requireAdminApiActor } from '@/lib/admin-auth/api-guard';
import { assertAdminCan } from '@/lib/admin-auth/permissions';
import { jsonError, jsonOk } from '@/lib/api-response';

import { publishShowcaseItems } from '../../../../../../modules/public-showcase/public-showcase.admin.service.js';
import { showcaseTypes } from '../../../../../../modules/public-showcase/public-showcase.rules.js';

// Slugs and cuids alike; kept short and free of whitespace and slashes so nothing odd
// reaches the audit log or a path.
const idSchema = z.string().trim().min(1).max(160).regex(/^[^\s/]{1,160}$/);

const bodySchema = z
  .object({
    type: z.enum(showcaseTypes),
    ids: z.array(idSchema).min(1).max(100),
    action: z.enum(['publish', 'unpublish']).default('publish'),
    locale: z.enum(['bn', 'en']).default('bn'),
    authorDisplayName: z.string().trim().min(1).max(120).optional(),
    reviewerDisplayName: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const POST = async (request: Request): Promise<Response> => {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  const denied = assertAdminCan(auth.actor, 'showcase.publish', request);
  if (denied) return denied;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return jsonError('INVALID_JSON', 'Invalid JSON body', 400);
  }
  const parsed = bodySchema.safeParse(payload);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid publish request', 422, parsed.error.flatten());

  const { type, ids, action, locale, authorDisplayName, reviewerDisplayName } = parsed.data;
  const result = await publishShowcaseItems({
    type,
    ids,
    action,
    locale,
    actor: { id: auth.actor.id, role: auth.actor.role, displayName: auth.actor.displayName },
    authorDisplayName,
    reviewerDisplayName,
    request,
  });

  if (!result.ok) {
    return jsonError(result.code, result.message, result.status, result.details);
  }
  return jsonOk(result.data, { headers: { 'Cache-Control': 'no-store' } });
};

