/* global Request, Response, URL */
import { z } from 'zod';

import { requireAdminPanelApiAccess, requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { aiSnapshotSchema, LEGACY_SOURCES } from '../../partner-auth/legacy-service-review.rules.js';
import { decideLegacyReview, listLegacyReviews, stageAiService } from '../../partner-auth/legacy-service-review.service.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { scanDeep } from '../../contact-guard/detect.js';
import { validateAdminAiService } from '../../partner-auth/admin-ai-service-validation.js';

export async function listLegacyServiceReviews(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  if (denied) return denied;
  const q = new URL(request.url).searchParams;
  const parsed = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).default('PENDING'),
    source: z.enum(LEGACY_SOURCES).optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0) }).safeParse(Object.fromEntries(q));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid filters', 422);
  const { status, source, limit, offset } = parsed.data;
  return jsonOk(await listLegacyReviews(status, source, limit, offset));
}

export async function decideLegacyServiceReview(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (!['ADMIN', 'SUPER_ADMIN'].includes(auth.actor.role)) return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  let body: unknown;
  try { body = await request.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON', 400); }
  const parsed = z.object({ action: z.enum(['approve', 'reject']), revision: z.number().int().positive(),
    note: z.string().trim().max(500).optional() }).strict().safeParse(body);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়।', 422);
  const { id } = await ctx.params;
  const result = await decideLegacyReview(id, parsed.data.revision, parsed.data.action, parsed.data.note, auth.actor.id);
  return result.ok ? jsonOk({ done: true }) : jsonError(result.code, result.message, result.httpStatus);
}

export async function editLegacyAiService(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  if (!['ADMIN', 'SUPER_ADMIN'].includes(auth.actor.role)) return jsonError('FORBIDDEN', 'অনুমতি নেই।', 403);
  const parsed = z.object({ revision: z.number().int().positive(), payload: aiSnapshotSchema }).strict()
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'সেবার তথ্য সঠিক নয়।', 422);
  const p = parsed.data.payload;
  if (scanDeep({ title: p.title, description: p.description, breedOrSemenType: p.breedOrSemenType,
    repeatServicePolicy: p.repeatServicePolicy, technicianServiceNote: p.technicianServiceNote }).hit) {
    return jsonError('CONTACT_INFO_NOT_ALLOWED', 'সেবার তথ্যে ব্যক্তিগত যোগাযোগের তথ্য দেবেন না।', 422);
  }
  const { id } = await ctx.params;
  const result = await getPrisma().$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "LegacyProviderServiceReview" WHERE id = ${id} FOR UPDATE`;
    const review = await tx.legacyProviderServiceReview.findUnique({ where: { id } });
    if (!review || review.source !== 'AI_TECHNICIAN') return 'missing';
    if (review.revision !== parsed.data.revision) return 'conflict';
    const service = await tx.aiTechnicianService.findUnique({ where: { id: review.sourceId } });
    if (!service || service.aiTechnicianId !== review.providerId || service.status === 'INACTIVE') return 'missing';
    const invalid = validateAdminAiService(service, p);
    if (invalid) return { invalid };
    const draft = await stageAiService(tx, review.sourceId, p, 'PARTNER_SUBMISSION');
    await tx.adminAuditEvent.create({ data: { actorUserId: auth.actor.id, actorRole: auth.actor.role,
      action: 'AI_SERVICE_EDIT', targetType: 'legacy_service_review', targetId: id, afterJson: { revision: draft.revision } } });
    return 'saved';
  });
  if (result === 'missing') return jsonError('NOT_FOUND', 'সেবা পাওয়া যায়নি।', 404);
  if (result === 'conflict') return jsonError('REVIEW_CONFLICT', 'সেবা পরিবর্তিত হয়েছে। আবার লোড করুন।', 409);
  if (typeof result === 'object') return jsonError('VALIDATION_ERROR', result.invalid, 422);
  return jsonOk({ saved: true });
}
