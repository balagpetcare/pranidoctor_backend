import { z } from 'zod';

import { getPrisma } from '../../shared/database/prisma.js';

import type { AdminActor, SvcFail, SvcOk } from './organization.service.js';
import { recordAdminAudit } from './portal-audit.js';
import { bullProposalSchema, toBullPatch } from './semen-changes.service.js';
import { saveBullDossierAsAdmin, type DossierWriteResult } from './semen-bull-dossier.service.js';
import { getBullForAdmin, type AdminBullDetail } from './semen-bulls.service.js';

const fail = (status: number, code: string, message: string): SvcFail => ({ ok: false, status, code, message });

export const batchDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'WITHDRAW']),
  reason: z.string().trim().max(300).optional(),
});

/**
 * Bull review. A company's bull starts as PENDING_VERIFICATION and only an admin moves it out; rejection needs a
 * written reason, which the company reads in its change history.
 */
export const bullDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'RETIRE']),
  reason: z.string().trim().max(300).optional(),
});

export async function decideBull(
  actor: AdminActor,
  bullId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ status: string }> | SvcFail> {
  const p = bullDecisionSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', p.error.issues[0]?.message ?? 'Invalid input');
  if (p.data.decision !== 'APPROVE' && !p.data.reason) return fail(422, 'REASON_REQUIRED', 'Reason required');
  const prisma = getPrisma();
  const bull = await prisma.semenBull.findUnique({ where: { id: bullId }, select: { id: true, status: true, code: true } });
  if (!bull) return fail(404, 'NOT_FOUND', 'Bull not found');
  const status =
    p.data.decision === 'APPROVE' ? 'APPROVED' : p.data.decision === 'REJECT' ? 'REJECTED' : 'RETIRED';
  await prisma.semenBull.update({
    where: { id: bull.id },
    data: {
      status,
      verifiedAt: status === 'APPROVED' ? new Date() : null,
      verifiedById: status === 'APPROVED' ? actor.id : null,
      needsHumanReview: false,
    },
  });
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: `SEMEN_BULL_${status}`,
    targetType: 'SemenBull',
    targetId: bull.id,
    reason: p.data.reason ?? null,
    before: { status: bull.status },
    after: { status },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { status } };
}

/** Every semen company, with the numbers an admin scans before opening one. */
export async function listSemenCompanies(): Promise<{
  items: {
    organizationId: string;
    nameBn: string;
    nameEn: string;
    status: string;
    providerId: string | null;
    providerName: string | null;
    providerLinked: boolean;
    maxMembers: number;
    activeMembers: number;
    permissionCeiling: string[];
    disabledModules: string[];
  }[];
}> {
  const prisma = getPrisma();
  const rows = await prisma.organization.findMany({
    where: { type: 'SEMEN_COMPANY' },
    orderBy: { nameEn: 'asc' },
    select: {
      id: true,
      nameBn: true,
      nameEn: true,
      status: true,
      maxMembers: true,
      permissionCeiling: true,
      semenProviderId: true,
      semenProvider: { select: { name: true } },
      moduleFlags: { where: { enabled: false }, select: { module: true } },
      _count: { select: { members: true } },
    },
  });
  return {
    items: rows.map((r) => ({
      organizationId: r.id,
      nameBn: r.nameBn,
      nameEn: r.nameEn,
      status: r.status,
      providerId: r.semenProviderId,
      providerName: r.semenProvider?.name ?? null,
      providerLinked: Boolean(r.semenProviderId),
      maxMembers: r.maxMembers,
      activeMembers: r._count.members,
      permissionCeiling: r.permissionCeiling,
      disabledModules: r.moduleFlags.map((f) => f.module),
    })),
  };
}

export async function decideBatch(actor: AdminActor, batchId: string, input: unknown, request?: Request): Promise<SvcOk<{ status: string }> | SvcFail> {
  const p = batchDecisionSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'Invalid input');
  if (p.data.decision !== 'APPROVE' && !p.data.reason) return fail(422, 'REASON_REQUIRED', 'Reason required');
  const prisma = getPrisma();
  const b = await prisma.semenBatch.findUnique({ where: { id: batchId } });
  if (!b) return fail(404, 'NOT_FOUND', 'Batch not found');
  const status = p.data.decision === 'APPROVE' ? 'APPROVED' : p.data.decision === 'REJECT' ? 'REJECTED' : 'WITHDRAWN';
  await prisma.semenBatch.update({
    where: { id: batchId },
    data: {
      status,
      verifiedAt: status === 'APPROVED' ? new Date() : null,
      verifiedById: status === 'APPROVED' ? actor.id : null,
      rejectReason: status === 'APPROVED' ? null : (p.data.reason ?? null),
    },
  });
  // An approved batch also approves its bull (a pending bull stays unseen by companies until then).
  if (status === 'APPROVED' && b.bullId) {
    await prisma.semenBull.updateMany({ where: { id: b.bullId, status: 'PENDING_VERIFICATION' }, data: { status: 'APPROVED', verifiedAt: new Date(), verifiedById: actor.id } });
  }
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: `SEMEN_BATCH_${status}`, targetType: 'SemenBatch', targetId: batchId, reason: p.data.reason ?? null, before: { status: b.status }, after: { status }, ...(request ? { request } : {}) });
  return { ok: true, value: { status } };
}

export const companyBatchSchema = z.object({
  semenProviderId: z.string().trim().min(1),
  batchNo: z.string().trim().min(1).max(64),
  bullCode: z.string().trim().min(1).max(64).optional(),
  bullName: z.string().trim().max(120).optional(),
  producedOn: z.coerce.date().optional(),
  expiresOn: z.coerce.date().optional(),
  strawsTotal: z.number().int().min(1).max(1_000_000).optional(),
});

/** An admin (or, later, the company's own portal) registers an official batch: it starts APPROVED. */
export async function createOfficialBatch(actor: AdminActor, input: unknown, request?: Request): Promise<SvcOk<{ id: string }> | SvcFail> {
  const p = companyBatchSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', p.error.issues[0]?.message ?? 'Invalid input');
  const d = p.data;
  const prisma = getPrisma();
  const provider = await prisma.semenProvider.findUnique({ where: { id: d.semenProviderId }, select: { id: true } });
  if (!provider) return fail(404, 'PROVIDER_NOT_FOUND', 'Provider not found');
  let bullId: string | null = null;
  if (d.bullCode) {
    const bull = await prisma.semenBull.upsert({
      where: { semenProviderId_code: { semenProviderId: d.semenProviderId, code: d.bullCode } },
      create: { semenProviderId: d.semenProviderId, code: d.bullCode, name: d.bullName ?? null, status: 'APPROVED', verifiedAt: new Date(), verifiedById: actor.id },
      update: { ...(d.bullName ? { name: d.bullName } : {}), status: 'APPROVED', verifiedAt: new Date(), verifiedById: actor.id },
    });
    bullId = bull.id;
  }
  const existing = await prisma.semenBatch.findUnique({ where: { semenProviderId_batchNo: { semenProviderId: d.semenProviderId, batchNo: d.batchNo } } });
  const data = {
    bullId,
    producedOn: d.producedOn ?? null,
    expiresOn: d.expiresOn ?? null,
    strawsTotal: d.strawsTotal ?? null,
    status: 'APPROVED' as const,
    origin: existing?.origin ?? 'ADMIN',
    verifiedAt: new Date(),
    verifiedById: actor.id,
    rejectReason: null,
  };
  const row = existing
    ? await prisma.semenBatch.update({ where: { id: existing.id }, data })
    : await prisma.semenBatch.create({ data: { semenProviderId: d.semenProviderId, batchNo: d.batchNo, ...data } });
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: existing ? 'SEMEN_BATCH_UPDATE' : 'SEMEN_BATCH_CREATE', targetType: 'SemenBatch', targetId: row.id, after: { batchNo: d.batchNo, semenProviderId: d.semenProviderId }, ...(request ? { request } : {}) });
  return { ok: true, value: { id: row.id } };
}

// ── the central bull register's write side ──────────────────────────────────────────────────────────────────
//
// Three actions that used to require opening one company at a time: create a bull under a named provider, correct
// any bull's record fields, and take a bull out of service. The field set is not restated here — `bullProposalSchema`
// and `toBullPatch` are the same pair the company portal and the change-request review use, so a column added to a
// bull cannot be writable on one surface and invisible on the other.

/** Create requires the code and the owning provider; everything else is the shared bull field set. */
export const adminBullCreateSchema = bullProposalSchema.extend({
  code: z.string().trim().min(1).max(64),
  semenProviderId: z.string().trim().min(1).max(64),
});

/** A correction carries an optional note; a removal must say why, exactly like cutting off a technician. */
const adminBullRemoveSchema = z.object({ reason: z.string().trim().min(10).max(300) }).strict();

const bullCodeTaken = (): SvcFail => fail(409, 'BULL_CODE_TAKEN', 'এই কোডে আরেকটি ষাঁড় আছে।');
const isUniqueViolation = (e: unknown): boolean =>
  e instanceof Error && 'code' in e && (e as { code?: unknown }).code === 'P2002';

/**
 * A bull created by a platform admin is approved on the spot. There is nobody above this actor to verify it
 * against, and sending an admin's own record into the admin review queue would only teach the queue to be ignored.
 */
export async function adminCreateBull(
  actor: AdminActor,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ bullId: string; status: string }> | SvcFail> {
  const parsed = adminBullCreateSchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid input');
  const { code, semenProviderId, ...rest } = parsed.data;
  const prisma = getPrisma();
  const provider = await prisma.semenProvider.findUnique({
    where: { id: semenProviderId },
    select: { id: true, name: true, organization: { select: { id: true } } },
  });
  if (!provider) return fail(404, 'PROVIDER_NOT_FOUND', 'Provider not found');

  try {
    const row = await prisma.semenBull.create({
      data: {
        ...toBullPatch(rest),
        semenProviderId,
        code,
        status: 'APPROVED',
        verifiedAt: new Date(),
        verifiedById: actor.id,
        dossierUpdatedAt: new Date(),
      },
      select: { id: true, status: true },
    });
    await recordAdminAudit({
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'SEMEN_BULL_CREATE',
      targetType: 'SemenBull',
      targetId: row.id,
      ...(provider.organization ? { organizationId: provider.organization.id } : {}),
      after: { code, semenProviderId, providerName: provider.name, status: row.status },
      ...(request ? { request } : {}),
    });
    return { ok: true, value: { bullId: row.id, status: row.status } };
  } catch (e) {
    if (isUniqueViolation(e)) return bullCodeTaken();
    throw e;
  }
}

/**
 * A correction to any bull's own columns. No change request is raised: the change-request queue exists so a
 * *company's* edit does not overwrite what a vet verified, and this actor is the reviewer.
 */
export async function adminUpdateBull(
  actor: AdminActor,
  bullId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ bullId: string; changed: string[] }> | SvcFail> {
  const parsed = bullProposalSchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid input');
  const data = toBullPatch(parsed.data);
  const changed = Object.keys(data);
  if (changed.length === 0) return fail(422, 'NOTHING_TO_CHANGE', 'পরিবর্তন করার কিছু নেই।');

  const prisma = getPrisma();
  const before = await prisma.semenBull.findUnique({
    where: { id: bullId },
    select: { id: true, code: true, status: true, semenProvider: { select: { name: true } } },
  });
  if (!before) return fail(404, 'NOT_FOUND', 'Bull not found');

  try {
    await prisma.semenBull.update({
      where: { id: bullId },
      data: { ...data, dossierUpdatedAt: new Date() },
    });
  } catch (e) {
    if (isUniqueViolation(e)) return bullCodeTaken();
    throw e;
  }
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SEMEN_BULL_UPDATE',
    targetType: 'SemenBull',
    targetId: bullId,
    reason: typeof (input as { reason?: unknown }).reason === 'string' ? String((input as { reason: string }).reason) : null,
    before: { code: before.code, status: before.status, providerName: before.semenProvider.name },
    after: { changed, ...(typeof data.code === 'string' ? { code: data.code } : {}) },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { bullId, changed } };
}

/**
 * Taking a bull out of service.
 *
 * A hard delete is only safe when nothing points at the bull. `SemenBatch.bullId` and
 * `SemenServiceTemplate.bullId` are both `SetNull`, and `AiServiceRecord.semenBullId` is a plain column with no
 * foreign key at all — so a delete does not fail, it quietly strips the bull off every batch that was produced from
 * it and leaves service records pointing at an id that no longer resolves. Those batches are the straw ledger and
 * those records are breeding history; neither can be rebuilt. Media, progeny, events and the public listing cascade,
 * which is correct: they are the bull's own dossier.
 *
 * So the rule is: delete only a bull with no batches, no listings, no service records and no open change request.
 * Anything else is archived by moving it to `RETIRED`, which keeps every reference intact and is reversible. There
 * is no `isArchived` column and none is needed — `RETIRED` is already the "no longer in the programme" state that
 * `decideBull` sets.
 */
export async function adminRemoveBull(
  actor: AdminActor,
  bullId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ mode: 'DELETED' | 'RETIRED'; references: BullReferences }> | SvcFail> {
  const parsed = adminBullRemoveSchema.safeParse(input);
  if (!parsed.success) return fail(422, 'REASON_REQUIRED', 'কেন সরানো হচ্ছে তা অন্তত ১০ অক্ষরে লিখুন।');
  const prisma = getPrisma();
  const bull = await prisma.semenBull.findUnique({
    where: { id: bullId },
    select: { id: true, code: true, status: true, semenProvider: { select: { name: true } } },
  });
  if (!bull) return fail(404, 'NOT_FOUND', 'Bull not found');

  const [batches, templates, serviceRecords, pendingChanges] = await Promise.all([
    prisma.semenBatch.count({ where: { bullId } }),
    prisma.semenServiceTemplate.count({ where: { bullId } }),
    prisma.aiServiceRecord.count({ where: { semenBullId: bullId } }),
    prisma.semenChangeRequest.count({ where: { targetType: 'BULL', targetId: bullId, status: 'PENDING' } }),
  ]);
  const references: BullReferences = { batches, templates, serviceRecords, pendingChanges };
  const blocked = batches + templates + serviceRecords + pendingChanges > 0;

  if (blocked) {
    await prisma.semenBull.update({
      where: { id: bullId },
      data: { status: 'RETIRED', needsHumanReview: false },
    });
  } else {
    await prisma.semenBull.delete({ where: { id: bullId } });
  }

  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: blocked ? 'SEMEN_BULL_RETIRED' : 'SEMEN_BULL_DELETE',
    targetType: 'SemenBull',
    targetId: bullId,
    reason: parsed.data.reason,
    before: { code: bull.code, status: bull.status, providerName: bull.semenProvider.name, references },
    after: { status: blocked ? 'RETIRED' : null },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { mode: blocked ? 'RETIRED' : 'DELETED', references } };
}

/** A reassignment must say why, exactly like a retire or a delete. */
const adminBullReassignSchema = z
  .object({ semenProviderId: z.string().trim().min(1).max(64), reason: z.string().trim().min(10).max(300) })
  .strict();

/**
 * Moving a bull to a different provider.
 *
 * This only ever touches `SemenBull.semenProviderId`. Every batch, service template and service record the bull
 * already has keeps its own `semenProviderId` exactly as it was written — those columns are not derived from the
 * bull and are never rewritten here, so a reassignment cannot retroactively change which company a past batch or
 * listing is attributed to; it only changes which company the bull belongs to from now on. (The cross-provider
 * register's per-bull stock and listing figures are built to find a bull's history under any provider it has ever
 * had batches or templates with, specifically so this history keeps showing up after a move — see `bullRegister`
 * in semen-bull-control.service.ts.)
 *
 * Reassigning away from an inactive/retired state is not blocked by reference counts the way delete is: moving a
 * bull with history to another provider does not destroy anything, so there is nothing to protect against — the
 * reference counts are only reported back for the admin's own context, not a precondition.
 */
export async function adminReassignBullProvider(
  actor: AdminActor,
  bullId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ bullId: string; semenProviderId: string; references: BullReferences }> | SvcFail> {
  const parsed = adminBullReassignSchema.safeParse(input);
  if (!parsed.success) return fail(422, 'REASON_REQUIRED', 'কেন সরানো হচ্ছে তা অন্তত ১০ অক্ষরে লিখুন।');
  const prisma = getPrisma();
  const bull = await prisma.semenBull.findUnique({
    where: { id: bullId },
    select: { id: true, code: true, semenProviderId: true, semenProvider: { select: { name: true, nameBn: true } } },
  });
  if (!bull) return fail(404, 'NOT_FOUND', 'Bull not found');
  if (parsed.data.semenProviderId === bull.semenProviderId) {
    return fail(422, 'SAME_PROVIDER', 'ষাঁড়টি ইতিমধ্যে এই প্রদানকারীর অধীনে আছে।');
  }
  const target = await prisma.semenProvider.findUnique({
    where: { id: parsed.data.semenProviderId },
    select: { id: true, name: true, nameBn: true },
  });
  if (!target) return fail(404, 'PROVIDER_NOT_FOUND', 'Provider not found');

  const [batches, templates, serviceRecords, pendingChanges] = await Promise.all([
    prisma.semenBatch.count({ where: { bullId } }),
    prisma.semenServiceTemplate.count({ where: { bullId } }),
    prisma.aiServiceRecord.count({ where: { semenBullId: bullId } }),
    prisma.semenChangeRequest.count({ where: { targetType: 'BULL', targetId: bullId, status: 'PENDING' } }),
  ]);
  const references: BullReferences = { batches, templates, serviceRecords, pendingChanges };

  try {
    await prisma.semenBull.update({
      where: { id: bullId },
      data: { semenProviderId: target.id, dossierUpdatedAt: new Date() },
    });
  } catch (e) {
    // Codes are unique per provider, so the target may already have its own bull with this one.
    if (isUniqueViolation(e)) {
      return fail(409, 'BULL_CODE_TAKEN', `${target.nameBn ?? target.name}-এর অধীনে ${bull.code} কোডে আরেকটি ষাঁড় আছে।`);
    }
    throw e;
  }

  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SEMEN_BULL_REASSIGN_PROVIDER',
    targetType: 'SemenBull',
    targetId: bullId,
    reason: parsed.data.reason,
    before: { code: bull.code, semenProviderId: bull.semenProviderId, providerName: bull.semenProvider.name },
    after: { semenProviderId: target.id, providerName: target.name, references },
    ...(request ? { request } : {}),
  });

  return { ok: true, value: { bullId, semenProviderId: target.id, references } };
}

/**
 * The admin editor's read: the whole dossier, not just the bull's own columns.
 *
 * Media, progeny and the record book are here because the admin edits the same document the company does — the
 * editor is one component, so it is fed one payload. `getBullForAdmin` owns the query and the mapping; this is
 * only the naming the admin API uses.
 */
export async function adminBullDossier(bullId: string): Promise<SvcOk<AdminBullDetail> | SvcFail> {
  return getBullForAdmin(bullId);
}

/**
 * Media, progeny and the record book for one bull, written directly.
 *
 * The company route refuses this on an approved bull and asks for a change request; here the actor *is* the
 * reviewer, so the write happens and the audit row carries what changed. Everything else — the diff by row id, the
 * one-cover rule, the per-kind file gate — is the same code the company portal runs.
 */
export async function adminSaveBullDossier(
  actor: AdminActor,
  bullId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<DossierWriteResult> | SvcFail> {
  return saveBullDossierAsAdmin(actor, bullId, input, request);
}

/** What points at a bull, the reason a delete is refused and a retire is done instead. */
export type BullReferences = {
  batches: number;
  templates: number;
  serviceRecords: number;
  pendingChanges: number;
};
