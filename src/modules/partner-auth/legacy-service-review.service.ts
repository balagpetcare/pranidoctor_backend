import { aiSnapshotSchema, healthSnapshotSchema, snapshotHash, type AiSnapshot, type LegacySource } from './legacy-service-review.rules.js';
import { readHwServices } from './partner-hw-services.service.js';
import type { LegacyProviderServiceReview, OfferingApproval, Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { enqueueInboxPush } from '../push/inbox-push.queue.js';

type Db = Prisma.TransactionClient;
interface Failure { ok: false; code: string; httpStatus: number; message: string }
const failure = (httpStatus: number, code: string, message: string): Failure => ({ ok: false, httpStatus, code, message });
class ReviewConflict extends Error {}

type AiRow = NonNullable<Awaited<ReturnType<Db['aiTechnicianService']['findUnique']>>>;
export function aiServiceSnapshot(row: AiRow): AiSnapshot {
  const decimal = (v: { toString(): string } | null): string | null => v?.toString() ?? null;
  return {
    title: row.title, animalType: row.animalType, breedOrSemenType: row.breedOrSemenType,
    description: row.description, basePrice: row.basePrice.toString(), semenPrice: decimal(row.semenPrice),
    aiServiceCharge: decimal(row.aiServiceCharge), visitFee: decimal(row.visitFee), emergencyFee: decimal(row.emergencyFee),
    offerPrice: decimal(row.offerPrice), discountPercent: decimal(row.discountPercent),
    repeatServicePolicy: row.repeatServicePolicy, followUpIncluded: row.followUpIncluded,
    technicianServiceNote: row.technicianServiceNote, isAvailable: row.isAvailable,
  };
}

const aiBaseline = (row: AiRow): string => snapshotHash({ snapshot: aiServiceSnapshot(row), status: row.status });
const jsonValue = (v: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

async function notifySubmitted(tx: Db, reviewId: string, source: LegacySource): Promise<void> {
  const admins = await tx.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' }, select: { id: true } });
  if (admins.length) await tx.notification.createMany({ data: admins.map(({ id: userId }) => ({
    userId, type: 'SYSTEM' as const, title: 'সেবা পর্যালোচনার আবেদন', body: 'সেবাদাতার জমা দেওয়া তথ্য যাচাই করুন।',
    metadataJson: { legacyServiceReview: true, reviewId, source },
  })) });
}

async function saveSnapshot(tx: Db, input: {
  source: LegacySource; sourceId: string; providerId: string; payload: unknown; baselineHash: string; origin: 'PARTNER_SUBMISSION' | 'LEGACY_INVENTORY';
}): Promise<LegacyProviderServiceReview> {
  const existing = await tx.legacyProviderServiceReview.findUnique({ where: { source_sourceId: { source: input.source, sourceId: input.sourceId } } });
  // An inventory scan never replaces a partner submission or a prior decision.
  if (existing && input.origin === 'LEGACY_INVENTORY') return existing;
  if (existing && existing.status === 'PENDING' && existing.baselineHash === input.baselineHash && snapshotHash(existing.payload) === snapshotHash(input.payload)) return existing;
  const values = { payload: jsonValue(input.payload), baselineHash: input.baselineHash, origin: input.origin,
    status: 'PENDING' as const, note: null, reviewedById: null, reviewedAt: null, submittedAt: new Date() };
  const review = existing
    ? await tx.legacyProviderServiceReview.update({ where: { id: existing.id }, data: { ...values, revision: { increment: 1 } } })
    : await tx.legacyProviderServiceReview.create({ data: { ...values, source: input.source, sourceId: input.sourceId, providerId: input.providerId } });
  if (input.origin === 'PARTNER_SUBMISSION') await notifySubmitted(tx, review.id, input.source);
  return review;
}

export async function stageHealthServices(tx: Db, profileId: string, services: unknown, origin: 'PARTNER_SUBMISSION' | 'LEGACY_INVENTORY'): Promise<LegacyProviderServiceReview> {
  const row = await tx.healthWorkerProfile.findUnique({ where: { id: profileId }, select: { servicesJson: true } });
  if (!row) throw new Error('Health worker not found');
  const payload = healthSnapshotSchema.parse({ services: services ?? readHwServices(row.servicesJson) });
  return saveSnapshot(tx, { source: 'HEALTH_WORKER', sourceId: profileId, providerId: profileId,
    payload, baselineHash: snapshotHash(row.servicesJson), origin });
}

export async function stageAiService(tx: Db, serviceId: string, patch: unknown, origin: 'PARTNER_SUBMISSION' | 'LEGACY_INVENTORY'): Promise<LegacyProviderServiceReview> {
  const row = await tx.aiTechnicianService.findUnique({ where: { id: serviceId } });
  if (!row) throw new Error('AI service not found');
  const existing = await tx.legacyProviderServiceReview.findUnique({ where: { source_sourceId: { source: 'AI_TECHNICIAN', sourceId: serviceId } } });
  const base = existing?.status === 'PENDING' && existing.baselineHash === aiBaseline(row)
    ? aiSnapshotSchema.parse(existing.payload) : aiServiceSnapshot(row);
  // Prisma Decimal values serialize to strings. Only validated, editable scalar fields survive parsing.
  const payload = aiSnapshotSchema.parse({ ...base, ...JSON.parse(JSON.stringify(patch ?? {})) as object });
  return saveSnapshot(tx, { source: 'AI_TECHNICIAN', sourceId: row.id, providerId: row.aiTechnicianId,
    payload, baselineHash: aiBaseline(row), origin });
}

export async function submitAiServicePatch(tx: Db, serviceId: string, patch: unknown): Promise<LegacyProviderServiceReview> {
  const row = await tx.aiTechnicianService.findUnique({ where: { id: serviceId } });
  if (!row || row.status === 'INACTIVE') throw new Error('Service is inactive');
  let proposal = patch;
  // Withdrawing availability changes the source baseline. Preserve any pending
  // edits when the replacement proposal is created against that new baseline.
  if (patch && typeof patch === 'object' && 'isAvailable' in patch && patch.isAvailable === false) {
    const previous = await tx.legacyProviderServiceReview.findUnique({ where: { source_sourceId: { source: 'AI_TECHNICIAN', sourceId: serviceId } } });
    if (previous?.status === 'PENDING' && previous.baselineHash === aiBaseline(row)) {
      proposal = { ...aiSnapshotSchema.parse(previous.payload), ...JSON.parse(JSON.stringify(patch)) as object };
    }
  }
  if (row.status === 'DRAFT' || row.status === 'REJECTED') {
    await tx.aiTechnicianService.update({ where: { id: serviceId }, data: { status: 'PENDING_REVIEW' } });
  }
  if (patch && typeof patch === 'object' && 'isAvailable' in patch && patch.isAvailable === false) {
    await tx.aiTechnicianService.update({ where: { id: serviceId }, data: { isAvailable: false } });
  }
  return stageAiService(tx, serviceId, proposal, 'PARTNER_SUBMISSION');
}

export async function aiPendingSnapshot(serviceId: string): Promise<AiSnapshot | null> {
  const db = getPrisma();
  const [review, row] = await Promise.all([
    db.legacyProviderServiceReview.findUnique({ where: { source_sourceId: { source: 'AI_TECHNICIAN', sourceId: serviceId } } }),
    db.aiTechnicianService.findUnique({ where: { id: serviceId } }),
  ]);
  if (review?.status !== 'PENDING') return null;
  if (!row || review.baselineHash !== aiBaseline(row)) return null;
  const parsed = aiSnapshotSchema.safeParse(review.payload);
  return parsed.success ? parsed.data : null;
}

interface AiReviewView { status: OfferingApproval; note: string | null; proposed: Prisma.JsonValue; revision: number }
export async function aiReviewViews(ids: string[]): Promise<Map<string, AiReviewView>> {
  const rows = await getPrisma().legacyProviderServiceReview.findMany({ where: { source: 'AI_TECHNICIAN', sourceId: { in: ids } } });
  return new Map(rows.map(r => [r.sourceId, { status: r.status, note: r.note, proposed: r.payload, revision: r.revision }]));
}

interface LegacyReviewListRow {
  id: string; source: string; providerId: string; providerName: string; payload: Prisma.JsonValue;
  current: AiSnapshot | { services: ReturnType<typeof readHwServices> } | null;
  templateLocked: boolean;
  origin: string; status: OfferingApproval; note: string | null; revision: number; submittedAt: string;
}
export async function listLegacyReviews(status: 'PENDING' | 'APPROVED' | 'REJECTED', source: LegacySource | undefined, limit: number, offset: number): Promise<{ total: number; rows: LegacyReviewListRow[] }> {
  const db = getPrisma();
  const where = { status, ...(source ? { source } : {}) };
  const [rows, total] = await Promise.all([
    db.legacyProviderServiceReview.findMany({ where, orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }], take: limit, skip: offset }),
    db.legacyProviderServiceReview.count({ where }),
  ]);
  const [workers, techs, aiServices] = await Promise.all([
    db.healthWorkerProfile.findMany({ where: { id: { in: rows.filter(r => r.source === 'HEALTH_WORKER').map(r => r.providerId) } }, select: { id: true, displayName: true, servicesJson: true, user: { select: { email: true, phone: true } } } }),
    db.aiTechnicianProfile.findMany({ where: { id: { in: rows.filter(r => r.source === 'AI_TECHNICIAN').map(r => r.providerId) } }, select: { id: true, displayName: true, user: { select: { email: true, phone: true } } } }),
    db.aiTechnicianService.findMany({ where: { id: { in: rows.filter(r => r.source === 'AI_TECHNICIAN').map(r => r.sourceId) } } }),
  ]);
  const names = new Map([...workers, ...techs].map(r => [r.id, r.displayName?.trim() || r.user.phone || r.user.email || r.id]));
  const workerCurrent = new Map(workers.map(r => [r.id, { services: readHwServices(r.servicesJson) }]));
  const aiCurrent = new Map(aiServices.filter(r => r.status === 'ACTIVE').map(r => [r.id, aiServiceSnapshot(r)]));
  const lockedIds = new Set(aiServices.filter(r => r.semenServiceTemplateId).map(r => r.id));
  return { total, rows: rows.map(r => {
    const live = r.source === 'HEALTH_WORKER' ? workerCurrent.get(r.sourceId) : aiCurrent.get(r.sourceId);
    const current = live && snapshotHash(live) !== snapshotHash(r.payload) ? live : null;
    return { id: r.id, source: r.source, providerId: r.providerId, providerName: names.get(r.providerId) ?? r.providerId,
      payload: r.payload, current, templateLocked: r.source === 'AI_TECHNICIAN' && lockedIds.has(r.sourceId),
      origin: r.origin, status: r.status, note: r.note, revision: r.revision, submittedAt: r.submittedAt.toISOString() };
  }) };
}

export async function decideLegacyReview(id: string, revision: number, action: 'approve' | 'reject', note: string | undefined, actorId: string): Promise<{ ok: true } | Failure> {
  try { return await getPrisma().$transaction(async tx => {
    const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true } });
    if (!actor || !['ADMIN', 'SUPER_ADMIN'].includes(actor.role)) return failure(403, 'FORBIDDEN', 'অনুমতি নেই।');
    const review = await tx.legacyProviderServiceReview.findUnique({ where: { id } });
    if (!review || review.status !== 'PENDING' || review.revision !== revision) return failure(409, 'REVIEW_CONFLICT', 'আবেদন পরিবর্তিত হয়েছে। আবার লোড করুন।');
    if (action === 'reject' && !note?.trim()) return failure(422, 'NOTE_REQUIRED', 'প্রত্যাখ্যানের কারণ লিখুন।');
    if (review.source === 'HEALTH_WORKER') {
      const row = await tx.healthWorkerProfile.findUnique({ where: { id: review.sourceId }, select: { id: true, userId: true, servicesJson: true, providerStatus: true, updatedAt: true } });
      if (action === 'approve' && (!row || row.id !== review.providerId || snapshotHash(row.servicesJson) !== review.baselineHash)) return failure(409, 'SOURCE_CHANGED', 'মূল সেবা পরিবর্তিত হয়েছে। আবার জমা দিন।');
      const payload = healthSnapshotSchema.safeParse(review.payload);
      if (action === 'approve') {
        if (!row || !payload.success) return failure(422, 'INVALID_SNAPSHOT', 'সেবার তথ্য সঠিক নয়।');
        if (row.providerStatus !== 'ACTIVE') return failure(409, 'PROFILE_NOT_ACTIVE', 'আগে সেবাদাতার প্রোফাইল অনুমোদন করুন।');
        const original = row.servicesJson && typeof row.servicesJson === 'object' && !Array.isArray(row.servicesJson) ? row.servicesJson : {};
        const updated = await tx.healthWorkerProfile.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data: { servicesJson: jsonValue({ ...original, services: payload.data.services }) } });
        if (!updated.count) throw new ReviewConflict();
      }
    } else if (review.source === 'AI_TECHNICIAN') {
      const row = await tx.aiTechnicianService.findUnique({ where: { id: review.sourceId } });
      const current = row && row.aiTechnicianId === review.providerId && aiBaseline(row) === review.baselineHash;
      if (action === 'approve' && !current) return failure(409, 'SOURCE_CHANGED', 'মূল সেবা পরিবর্তিত হয়েছে। আবার জমা দিন।');
      const payload = aiSnapshotSchema.safeParse(review.payload);
      if (action === 'approve') {
        if (!row || !payload.success) return failure(422, 'INVALID_SNAPSHOT', 'সেবার তথ্য সঠিক নয়।');
        const profile = await tx.aiTechnicianProfile.findUnique({ where: { id: row.aiTechnicianId }, select: { providerStatus: true } });
        if (profile?.providerStatus !== 'ACTIVE' || row.status === 'INACTIVE') return failure(409, 'PROFILE_NOT_ACTIVE', 'সেবাদাতার সক্রিয় প্রোফাইল প্রয়োজন।');
        const updated = await tx.aiTechnicianService.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data: { ...payload.data, status: 'ACTIVE' } });
        if (!updated.count) throw new ReviewConflict();
      } else if (current && row && (row.status === 'PENDING_REVIEW' || row.status === 'DRAFT')) {
        const updated = await tx.aiTechnicianService.updateMany({ where: { id: row.id, updatedAt: row.updatedAt }, data: { status: 'REJECTED' } });
        if (!updated.count) throw new ReviewConflict();
      }
    } else return failure(422, 'UNKNOWN_SOURCE', 'অজানা সেবার ধরন।');
    const changed = await tx.legacyProviderServiceReview.updateMany({ where: { id, revision, status: 'PENDING' }, data: {
      status: action === 'approve' ? 'APPROVED' : 'REJECTED', note: note?.trim() || null, reviewedById: actorId, reviewedAt: new Date(),
    } });
    if (!changed.count) throw new ReviewConflict();
    await tx.adminAuditEvent.create({ data: { actorUserId: actorId, actorRole: actor.role, action: 'LEGACY_SERVICE_REVIEW', targetType: 'legacy_service_review', targetId: id,
      afterJson: { action, revision, source: review.source } } });
    const profile = review.source === 'HEALTH_WORKER'
      ? await tx.healthWorkerProfile.findUnique({ where: { id: review.providerId }, select: { userId: true } })
      : await tx.aiTechnicianProfile.findUnique({ where: { id: review.providerId }, select: { userId: true } });
    if (profile) {
      const notice = await tx.notification.create({ data: { userId: profile.userId, type: 'SYSTEM', title: 'সেবার পর্যালোচনার সিদ্ধান্ত',
        body: note?.trim() || (action === 'approve' ? 'আপনার সেবা অনুমোদিত হয়েছে।' : 'আপনার সেবা প্রত্যাখ্যাত হয়েছে।'),
        metadataJson: { legacyServiceReview: true, subject: 'service', reviewId: id, action } } });
      await enqueueInboxPush(notice?.id);
    }
    return { ok: true as const };
  }); } catch (error) {
    if (error instanceof ReviewConflict) return failure(409, 'REVIEW_CONFLICT', 'আবেদন পরিবর্তিত হয়েছে। আবার লোড করুন।');
    throw error;
  }
}
