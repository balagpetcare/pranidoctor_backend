import { z } from 'zod';

import { getPrisma } from '../../shared/database/prisma.js';

import type { AdminActor, SvcFail, SvcOk } from './organization.service.js';
import { recordAdminAudit } from './portal-audit.js';

const fail = (status: number, code: string, message: string): SvcFail => ({ ok: false, status, code, message });

export const batchDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'WITHDRAW']),
  reason: z.string().trim().max(300).optional(),
});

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
