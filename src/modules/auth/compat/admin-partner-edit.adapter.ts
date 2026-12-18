import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { publicMobileAssetBaseUrl } from '../../../legacy/web/lib/mobile-api/public-base-url.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { adminPracticeSchema, adminSaveDoctorPractice } from '../../partner-auth/admin-doctor-practice.service.js';
import { isDocumentType, uploadMyDocument } from '../../partner-auth/partner-documents.service.js';
import { isPartnerRole } from '../../partner-auth/partner-roles.js';
import { adminProviderProfileSchema, getAdminProviderProfile, saveAdminProviderProfile } from '../../partner-auth/admin-partner-profile.service.js';
import { getHwServices, normalizeHwServices } from '../../partner-auth/partner-hw-services.service.js';
import { stageHealthServices, decideLegacyReview, stageAiService, aiServiceSnapshot } from '../../partner-auth/legacy-service-review.service.js';
import { aiSnapshotSchema, healthSnapshotSchema, snapshotHash } from '../../partner-auth/legacy-service-review.rules.js';
import { scanDeep } from '../../contact-guard/detect.js';
import { validateAdminAiService } from '../../partner-auth/admin-ai-service-validation.js';
import { z } from 'zod';

async function adminActor(request: Request) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') {
    return { ok: false as const, response: jsonError('FORBIDDEN', 'অনুমতি নেই।', 403) };
  }
  return auth;
}

export async function handleAdminPracticeEdit(request: Request, ctx: { params: Promise<{ role: string; id: string }> }) {
  const auth = await adminActor(request);
  if (!auth.ok) return auth.response;
  const { role, id } = await ctx.params;
  if (role !== 'DOCTOR') return jsonError('VALIDATION_ERROR', 'ভূমিকা সঠিক নয়।', 422);
  const parsed = adminPracticeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'প্র্যাকটিসের তথ্য সম্পূর্ণ ও সঠিকভাবে দিন।', 422);
  const result = await adminSaveDoctorPractice(id, parsed.data, auth.actor.id);
  return result.ok ? jsonOk({ saved: true }) : jsonError('PRACTICE_FAILED', result.message, result.status);
}

export async function handleAdminPartnerDocumentUpload(request: Request, ctx: { params: Promise<{ role: string; id: string }> }) {
  const auth = await adminActor(request);
  if (!auth.ok) return auth.response;
  const { role, id } = await ctx.params;
  if (!isPartnerRole(role)) return jsonError('VALIDATION_ERROR', 'ভূমিকা সঠিক নয়।', 422);
  const profile = role === 'DOCTOR'
    ? await getPrisma().doctorProfile.findUnique({ where: { id }, select: { userId: true } })
    : role === 'AI_TECHNICIAN'
      ? await getPrisma().aiTechnicianProfile.findUnique({ where: { id }, select: { userId: true } })
      : await getPrisma().healthWorkerProfile.findUnique({ where: { id }, select: { userId: true } });
  if (!profile) return jsonError('NOT_FOUND', 'আবেদন পাওয়া যায়নি।', 404);
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > 9 * 1024 * 1024) return jsonError('FILE_TOO_LARGE', 'ফাইলের আকার বেশি।', 413);
  const form = await request.formData().catch(() => null);
  const type = form?.get('type');
  const file = form?.get('file');
  const title = form?.get('title');
  if (!isDocumentType(type) || !(file instanceof File)) return jsonError('VALIDATION_ERROR', 'নথির ধরন ও ফাইল দিন।', 422);
  if (file.size > 8 * 1024 * 1024) return jsonError('FILE_TOO_LARGE', 'ফাইলের আকার বেশি।', 413);
  const result = await uploadMyDocument({
    userId: profile.userId, role, type, title: typeof title === 'string' ? title : undefined,
    file: { buffer: Buffer.from(await file.arrayBuffer()), name: file.name || 'document', mime: file.type || null },
    appBaseUrl: publicMobileAssetBaseUrl(request), adminActor: auth.actor,
  });
  return result.ok ? jsonOk({ documentId: result.documentId }, { status: 201 })
    : jsonError(result.code, result.message, result.httpStatus);
}

type PartnerCtx = { params: Promise<{ role: string; id: string }> };
export async function handleAdminProviderProfile(request: Request, ctx: PartnerCtx) {
  const auth = await adminActor(request);
  if (!auth.ok) return auth.response;
  const { role, id } = await ctx.params;
  if (role !== 'AI_TECHNICIAN' && role !== 'HEALTH_WORKER') return jsonError('VALIDATION_ERROR', 'ভূমিকা সঠিক নয়।', 422);
  if (request.method === 'GET') {
    const profile = await getAdminProviderProfile(role, id);
    return profile ? jsonOk(profile) : jsonError('NOT_FOUND', 'প্রোফাইল পাওয়া যায়নি।', 404);
  }
  const parsed = adminProviderProfileSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'প্রোফাইলের তথ্য সঠিক নয়।', 422);
  if (scanDeep({ displayName: parsed.data.displayName, bio: parsed.data.bio }).hit) {
    return jsonError('CONTACT_INFO_NOT_ALLOWED', 'প্রকাশিত তথ্যে ব্যক্তিগত যোগাযোগের তথ্য দেবেন না।', 422);
  }
  try {
    const saved = await saveAdminProviderProfile(role, id, parsed.data, auth.actor);
    if (!saved) return jsonError('NOT_FOUND', 'প্রোফাইল পাওয়া যায়নি।', 404);
    return jsonOk(await getAdminProviderProfile(role, id));
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return jsonError('DUPLICATE_FIELD', 'ইমেইল বা ফোন অন্য অ্যাকাউন্টে আছে।', 409);
    }
    throw error;
  }
}

export async function handleAdminHealthServices(request: Request, ctx: PartnerCtx) {
  const auth = await adminActor(request);
  if (!auth.ok) return auth.response;
  const { role, id } = await ctx.params;
  if (role !== 'HEALTH_WORKER') return jsonError('VALIDATION_ERROR', 'ভূমিকা সঠিক নয়।', 422);
  const worker = await getPrisma().healthWorkerProfile.findUnique({
    where: { id }, select: { userId: true, providerStatus: true, user: { select: { role: true } } },
  });
  if (!worker || !['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'].includes(worker.user.role)) {
    return jsonError('NOT_FOUND', 'স্বাস্থ্যকর্মী পাওয়া যায়নি।', 404);
  }
  if (request.method === 'GET') {
    const result = await getHwServices(worker.userId);
    return result.ok ? jsonOk({ ...result.data, canPublish: worker.providerStatus === 'ACTIVE' })
      : jsonError(result.code, result.message, result.httpStatus);
  }
  const parsed = z.object({ services: healthSnapshotSchema.shape.services, publish: z.boolean() }).strict()
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'সেবার তথ্য সঠিক নয়।', 422);
  const normalized = normalizeHwServices(parsed.data.services);
  if (!normalized.ok) return jsonError('VALIDATION_ERROR', normalized.message, 422);
  if (scanDeep(normalized.value.map(s => ({ name: s.name, description: s.description }))).hit) {
    return jsonError('CONTACT_INFO_NOT_ALLOWED', 'সেবার তথ্যে ব্যক্তিগত যোগাযোগের তথ্য দেবেন না।', 422);
  }
  if (parsed.data.publish && worker.providerStatus !== 'ACTIVE') return jsonError('PROFILE_NOT_ACTIVE', 'আগে প্রোফাইল অনুমোদন করুন।', 409);
  const review = await getPrisma().$transaction(async tx => {
    const draft = await stageHealthServices(tx, id, normalized.value, 'PARTNER_SUBMISSION');
    await tx.adminAuditEvent.create({ data: { actorUserId: auth.actor.id, actorRole: auth.actor.role,
      action: 'HEALTH_SERVICES_EDIT', targetType: 'health_worker', targetId: id } });
    return draft;
  });
  if (parsed.data.publish) {
    const result = await decideLegacyReview(review.id, review.revision, 'approve', undefined, auth.actor.id);
    if (!result.ok) return jsonError(result.code, result.message + ' খসড়া সংরক্ষিত আছে।', result.httpStatus);
  }
  return jsonOk({ saved: true, published: parsed.data.publish });
}

export async function handleAdminProviderServices(request: Request, ctx: PartnerCtx) {
  const { role, id } = await ctx.params;
  if (role === 'HEALTH_WORKER') return handleAdminHealthServices(request, ctx);
  const auth = await adminActor(request);
  if (!auth.ok) return auth.response;
  if (role !== 'AI_TECHNICIAN') return jsonError('VALIDATION_ERROR', 'ভূমিকা সঠিক নয়।', 422);
  const db = getPrisma();
  const profile = await db.aiTechnicianProfile.findUnique({ where: { id }, select: { user: { select: { role: true } } } });
  if (!profile || !['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'].includes(profile.user.role)) {
    return jsonError('NOT_FOUND', 'টেকনিশিয়ান পাওয়া যায়নি।', 404);
  }
  if (request.method === 'GET') {
    const raw = Number(new URL(request.url).searchParams.get('offset') ?? 0);
    const offset = Number.isSafeInteger(raw) && raw >= 0 ? raw : 0;
    const [rows, total] = await Promise.all([
      db.aiTechnicianService.findMany({ where: { aiTechnicianId: id }, orderBy: { id: 'asc' }, take: 100, skip: offset }),
      db.aiTechnicianService.count({ where: { aiTechnicianId: id } }),
    ]);
    const reviews = await db.legacyProviderServiceReview.findMany({ where: { source: 'AI_TECHNICIAN', sourceId: { in: rows.map(r => r.id) } } });
    const byId = new Map(reviews.map(r => [r.sourceId, r]));
    return jsonOk({ total, services: rows.map(row => {
      const review = byId.get(row.id);
      const current = aiServiceSnapshot(row);
      const proposed = review?.status === 'PENDING' && review.baselineHash === snapshotHash({ snapshot: current, status: row.status })
        ? aiSnapshotSchema.safeParse(review.payload) : null;
      return { id: row.id, revision: review?.revision ?? null, updatedAt: row.updatedAt.toISOString(), status: row.status,
        templateLocked: !!row.semenServiceTemplateId,
        payload: proposed?.success ? proposed.data : current };
    }) });
  }
  const parsed = z.object({ serviceId: z.string().min(1).max(64), revision: z.number().int().positive().nullable(),
    updatedAt: z.string().datetime(), payload: aiSnapshotSchema }).strict().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'সেবার তথ্য সঠিক নয়।', 422);
  const p = parsed.data.payload;
  if (scanDeep({ title: p.title, description: p.description, breedOrSemenType: p.breedOrSemenType,
    repeatServicePolicy: p.repeatServicePolicy, technicianServiceNote: p.technicianServiceNote }).hit) {
    return jsonError('CONTACT_INFO_NOT_ALLOWED', 'সেবার তথ্যে ব্যক্তিগত যোগাযোগের তথ্য দেবেন না।', 422);
  }
  const result = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "AiTechnicianService" WHERE id = ${parsed.data.serviceId} FOR UPDATE`;
    const row = await tx.aiTechnicianService.findFirst({ where: { id: parsed.data.serviceId, aiTechnicianId: id } });
    if (!row || row.status === 'INACTIVE') return 'missing';
    const invalid = validateAdminAiService(row, p);
    if (invalid) return { invalid };
    const review = await tx.legacyProviderServiceReview.findUnique({ where: { source_sourceId: { source: 'AI_TECHNICIAN', sourceId: row.id } } });
    if (row.updatedAt.toISOString() !== parsed.data.updatedAt || (review?.revision ?? null) !== parsed.data.revision) return 'conflict';
    const draft = await stageAiService(tx, row.id, p, 'PARTNER_SUBMISSION');
    await tx.adminAuditEvent.create({ data: { actorUserId: auth.actor.id, actorRole: auth.actor.role,
      action: 'AI_SERVICE_EDIT', targetType: 'legacy_service_review', targetId: draft.id, afterJson: { revision: draft.revision } } });
    return 'saved';
  });
  if (result === 'missing') return jsonError('NOT_FOUND', 'সম্পাদনাযোগ্য সেবা পাওয়া যায়নি।', 404);
  if (result === 'conflict') return jsonError('REVIEW_CONFLICT', 'সেবা পরিবর্তিত হয়েছে। আবার লোড করুন।', 409);
  if (typeof result === 'object') return jsonError('VALIDATION_ERROR', result.invalid, 422);
  return jsonOk({ saved: true });
}
