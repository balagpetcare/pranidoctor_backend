import type { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { areaLimitsFor, checkAreaSelection } from './partner-area.rules.js';
import { getUnionLimits } from './partner-coverage-settings.service.js';
import { syncTechnicianCoverageIndex } from './partner-coverage-index.js';
import type { PartnerRole } from './partner-roles.js';
import { doctorDistrictLimit } from '../partner-packages/partner-package.service.js';
import { enqueueInboxPush } from '../push/inbox-push.queue.js';

type Db = ReturnType<typeof getPrisma>;
type Tx = Prisma.TransactionClient;
type Profile = { id: string; userId: string; providerStatus: string };
type Proposal = { id: string; areaIds: string[]; createdAt: Date };
type Result<T> = { ok: true; data: T } | { ok: false; httpStatus: number; code: string; message: string };
const fail = (code: string, message: string, httpStatus = 422): Result<never> => ({ ok: false, code, message, httpStatus });
const targetType = (role: PartnerRole) => 'coverage_' + role;

export async function coverageProfile(db: Db | Tx, userId: string, role: PartnerRole): Promise<Profile | null> {
  const select = { id: true, userId: true, providerStatus: true } as const;
  if (role === 'DOCTOR') return db.doctorProfile.findUnique({ where: { userId }, select });
  if (role === 'AI_TECHNICIAN') return db.aiTechnicianProfile.findUnique({ where: { userId }, select });
  return db.healthWorkerProfile.findUnique({ where: { userId }, select });
}

async function selectedIds(db: Db | Tx, role: PartnerRole, id: string) {
  if (role === 'DOCTOR') return (await db.doctorProfileArea.findMany({ where: { doctorId: id }, orderBy: { priority: 'asc' } })).map(a => a.areaId);
  if (role === 'AI_TECHNICIAN') return (await db.aiTechnicianProfileArea.findMany({ where: { aiTechnicianId: id }, orderBy: { priority: 'asc' } })).map(a => a.areaId);
  return (await db.healthWorkerProfileArea.findMany({ where: { healthWorkerId: id }, orderBy: { priority: 'asc' } })).map(a => a.areaId);
}

async function validate(db: Db | Tx, role: PartnerRole, ids: string[], doctorId?: string) {
  const [found, limits] = await Promise.all([
    db.area.findMany({ where: { id: { in: ids } }, select: { id: true, type: true, parentId: true, isActive: true } }),
    getUnionLimits(db),
  ]);
  const general = areaLimitsFor(role, limits);
  const districts = doctorId ? await doctorDistrictLimit(doctorId, general.districts) : general.districts;
  return checkAreaSelection(ids, found, { ...general, districts }, role);
}

export async function validateNewCoverage(role: PartnerRole, ids: string[]) {
  return validate(getPrisma(), role, ids);
}

async function replace(tx: Tx, role: PartnerRole, id: string, ids: string[]) {
  if (role === 'DOCTOR') {
    await tx.doctorProfileArea.deleteMany({ where: { doctorId: id } });
    if (ids.length) await tx.doctorProfileArea.createMany({ data: ids.map((areaId, priority) => ({ doctorId: id, areaId, priority })) });
  } else if (role === 'AI_TECHNICIAN') {
    await tx.aiTechnicianProfileArea.deleteMany({ where: { aiTechnicianId: id } });
    if (ids.length) await tx.aiTechnicianProfileArea.createMany({ data: ids.map((areaId, priority) => ({ aiTechnicianId: id, areaId, priority })) });
    // Request matching reads `AiTechnicianDivisionServiceArea`; keep it in this transaction so the table never lags.
    await syncTechnicianCoverageIndex(tx, id);
  } else {
    await tx.healthWorkerProfileArea.deleteMany({ where: { healthWorkerId: id } });
    if (ids.length) await tx.healthWorkerProfileArea.createMany({ data: ids.map((areaId, priority) => ({ healthWorkerId: id, areaId, priority })) });
  }
}

/** Append-only requests and decisions use the existing audit store. Only approved links drive discovery. */
export async function pendingCoverage(db: Db | Tx, role: PartnerRole, id: string): Promise<Proposal | null> {
  const request = await db.adminAuditEvent.findFirst({
    where: { targetType: targetType(role), targetId: id, action: 'COVERAGE_REQUESTED' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  if (!request) return null;
  const decision = await db.adminAuditEvent.findFirst({
    where: { targetType: targetType(role), targetId: id, action: { in: ['COVERAGE_APPROVED', 'COVERAGE_REJECTED', 'COVERAGE_CHANGES'] },
      afterJson: { path: ['requestId'], equals: request.id } },
    select: { id: true },
  });
  if (decision) return null;
  const payload = request.afterJson as { areaIds?: unknown } | null;
  if (!Array.isArray(payload?.areaIds) || !payload.areaIds.every((v): v is string => typeof v === 'string')) return null;
  return { id: request.id, areaIds: payload.areaIds, createdAt: request.createdAt };
}

export async function submitCoverage(userId: string, role: PartnerRole, ids: string[]): Promise<Result<{ pending: boolean }>> {
  const db = getPrisma();
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const profile = await coverageProfile(tx, userId, role);
    if (!profile) return fail('NO_PROFILE', 'এই ভূমিকার প্রোফাইল পাওয়া যায়নি।', 403);
    const checked = await validate(tx, role, ids, role === 'DOCTOR' ? profile.id : undefined);
    if (!checked.ok) return fail('INVALID_AREA', checked.message);
    const old = await selectedIds(tx, role, profile.id);
    const same = old.length === checked.ids.length && old.every(id => checked.ids.includes(id));
    const pending = await pendingCoverage(tx, role, profile.id);
    if (same && !pending) return { ok: true, data: { pending: false } };
    if (profile.providerStatus === 'ACTIVE' || profile.providerStatus === 'SUSPENDED' || pending) {
      const request = await tx.adminAuditEvent.create({ data: {
        actorUserId: userId, actorRole: role, action: 'COVERAGE_REQUESTED', targetType: targetType(role), targetId: profile.id,
        afterJson: { areaIds: checked.ids },
      } });
      const admins = await tx.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' }, select: { id: true } });
      if (admins.length) await tx.notification.createMany({ data: admins.map(({ id }) => ({
        userId: id, type: 'SYSTEM' as const, title: 'সার্ভিস কভারেজ যাচাই',
        body: 'নতুন সার্ভিস এলাকার আবেদন এসেছে।', metadataJson: { coverageReview: true, role, profileId: profile.id, requestId: request.id },
      })) });
      return { ok: true, data: { pending: true } };
    }
    // Initial onboarding has no approved coverage yet; the application itself remains subject to approval.
    await replace(tx, role, profile.id, checked.ids);
    return { ok: true, data: { pending: false } };
  });
}

export async function decideCoverage(role: PartnerRole, profileId: string, requestId: string,
  actorId: string, actorRole: string, action: 'approve' | 'reject' | 'request_changes', note?: string): Promise<Result<{ done: true }>> {
  const db = getPrisma();
  const profile = role === 'DOCTOR'
    ? await db.doctorProfile.findUnique({ where: { id: profileId }, select: { userId: true } })
    : role === 'AI_TECHNICIAN'
      ? await db.aiTechnicianProfile.findUnique({ where: { id: profileId }, select: { userId: true } })
      : await db.healthWorkerProfile.findUnique({ where: { id: profileId }, select: { userId: true } });
  if (!profile) return fail('NOT_FOUND', 'প্রোফাইল পাওয়া যায়নি।', 404);
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${profile.userId} FOR UPDATE`;
    const pending = await pendingCoverage(tx, role, profileId);
    if (!pending || pending.id !== requestId) return fail('REVIEW_CONFLICT', 'আবেদনটি পরিবর্তিত হয়েছে। আবার লোড করুন।', 409);
    if (action !== 'approve' && !note?.trim()) return fail('NOTE_REQUIRED', 'সিদ্ধান্তের কারণ লিখুন।');
    if (action === 'approve') {
      const checked = await validate(tx, role, pending.areaIds);
      if (!checked.ok) return fail('INVALID_AREA', checked.message);
      await replace(tx, role, profileId, checked.ids);
    }
    await tx.adminAuditEvent.create({ data: {
      actorUserId: actorId, actorRole, targetType: targetType(role), targetId: profileId,
      action: action === 'approve' ? 'COVERAGE_APPROVED' : action === 'reject' ? 'COVERAGE_REJECTED' : 'COVERAGE_CHANGES',
      reason: note?.trim() || null, afterJson: { requestId },
    } });
    const notice = await tx.notification.create({ data: { userId: profile.userId, type: 'SYSTEM',
      title: action === 'approve' ? 'সার্ভিস কভারেজ অনুমোদিত' : 'সার্ভিস কভারেজের সিদ্ধান্ত',
      body: note?.trim() || 'আপনার সার্ভিস কভারেজ অনুমোদিত হয়েছে।', metadataJson: { coverageReview: true, subject: 'location', role, requestId, action } } });
    await enqueueInboxPush(notice?.id);
    return { ok: true, data: { done: true } };
  });
}

export async function coverageReview(role: PartnerRole, profileId: string) {
  const db = getPrisma();
  const pending = await pendingCoverage(db, role, profileId);
  const ids = await selectedIds(db, role, profileId);
  const areas = await db.area.findMany({ where: { id: { in: [...new Set([...ids, ...(pending?.areaIds ?? [])])] } },
    select: { id: true, name: true, nameBn: true, type: true, parentId: true } });
  return { pending, selectedIds: ids, areas };
}

export async function partnerPendingCoverage(userId: string, role: PartnerRole) {
  const db = getPrisma();
  const profile = await coverageProfile(db, userId, role);
  return profile ? pendingCoverage(db, role, profile.id) : null;
}

export async function adminSetCoverage(role: PartnerRole, profileId: string, ids: string[], actorId: string, actorRole: string): Promise<Result<{ done: true }>> {
  const db = getPrisma();
  const profile = role === 'DOCTOR'
    ? await db.doctorProfile.findUnique({ where: { id: profileId }, select: { userId: true } })
    : role === 'AI_TECHNICIAN'
      ? await db.aiTechnicianProfile.findUnique({ where: { id: profileId }, select: { userId: true } })
      : await db.healthWorkerProfile.findUnique({ where: { id: profileId }, select: { userId: true } });
  if (!profile) return fail('NOT_FOUND', 'প্রোফাইল পাওয়া যায়নি।', 404);
  return db.$transaction(tx => adminSetCoverageInTransaction(tx, role, profileId, profile.userId, ids, actorId, actorRole));
}

export async function adminSetCoverageInTransaction(tx: Tx, role: PartnerRole, profileId: string, userId: string,
  ids: string[], actorId: string, actorRole: string): Promise<Result<{ done: true }>> {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const current = await selectedIds(tx, role, profileId);
    const requested = [...new Set(ids)];
    if (current.length === requested.length && current.every(id => requested.includes(id))) {
      return { ok: true, data: { done: true } };
    }
    const checked = await validate(tx, role, requested);
    if (!checked.ok) return fail('INVALID_AREA', checked.message);
    const pending = await pendingCoverage(tx, role, profileId);
    await replace(tx, role, profileId, checked.ids);
    if (pending) await tx.adminAuditEvent.create({ data: {
      actorUserId: actorId, actorRole, targetType: targetType(role), targetId: profileId,
      action: 'COVERAGE_CHANGES', reason: 'Admin updated coverage directly.', afterJson: { requestId: pending.id },
    } });
    await tx.adminAuditEvent.create({ data: {
      actorUserId: actorId, actorRole, targetType: targetType(role), targetId: profileId,
      action: 'COVERAGE_ADMIN_SET', afterJson: { areaIds: checked.ids },
    } });
    return { ok: true, data: { done: true } };
}

