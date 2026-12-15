import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { recordAdminAudit } from './portal-audit.js';

const inputSchema = z.object({ basePrice: z.number().positive(), offerPrice: z.number().positive().optional(), discountPercent: z.number().min(0).max(100).optional(), availability: z.boolean() }).refine((v) => !(v.offerPrice !== undefined && v.discountPercent !== undefined), 'Choose offer price or discount, not both');
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const fail = (status: number, code: string, message: string) => ({ ok: false as const, status, code, message });
export async function submitSemenPricing(actor: { id: string; role: string }, templateId: string, input: unknown, request?: Request) {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') return fail(403, 'FORBIDDEN', 'Admin access required.');
  const parsed = inputSchema.safeParse(input); if (!parsed.success) return fail(422, 'INVALID_INPUT', 'Invalid pricing or availability.');
  const p = getPrisma(); const row = await p.semenServiceTemplate.findUnique({ where: { id: templateId }, select: { id: true, approvalStatus: true, submittedById: true } });
  if (!row) return fail(404, 'NOT_FOUND', 'Template not found.');
  const pendingChange = { ...parsed.data }; const pendingChangeHash = hash(pendingChange);
  const updated = await p.semenServiceTemplate.update({ where: { id: row.id }, data: { pendingChangeJson: pendingChange, pendingChangeHash, approvalStatus: 'PENDING_REVIEW', submittedById: actor.id }, select: { id: true, approvalStatus: true, pendingChangeHash: true } });
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: 'SEMEN_PRICING_SUBMIT', targetType: 'SemenServiceTemplate', targetId: row.id, after: { pendingChangeHash }, ...(request ? { request } : {}) });
  return { ok: true as const, value: updated };
}
export async function reviewSemenPricing(actor: { id: string; role: string }, templateId: string, decision: 'APPROVE' | 'REJECT', reason?: string, request?: Request) {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') return fail(403, 'FORBIDDEN', 'Admin access required.');
  const p = getPrisma(); const row = await p.semenServiceTemplate.findUnique({ where: { id: templateId }, select: { id: true, submittedById: true, pendingChangeJson: true, pendingChangeHash: true, approvalStatus: true } });
  if (!row) return fail(404, 'NOT_FOUND', 'Template not found.');
  if (row.submittedById === actor.id) return fail(409, 'SELF_REVIEW_DENIED', 'A different admin must review the submission.');
  if (row.approvalStatus !== 'PENDING_REVIEW' || !row.pendingChangeJson || !row.pendingChangeHash) return fail(409, 'NO_PENDING_CHANGE', 'No pending change.');
  if (hash(row.pendingChangeJson) !== row.pendingChangeHash) return fail(409, 'HASH_MISMATCH', 'Pending change hash mismatch.');
  if (decision === 'REJECT' && !reason?.trim()) return fail(422, 'REASON_REQUIRED', 'Rejection reason required.');
  const data = decision === 'APPROVE' ? { approvalStatus: 'APPROVED' as const, pendingChangeJson: Prisma.JsonNull, pendingChangeHash: null, rejectedReason: null } : { approvalStatus: 'REJECTED' as const, pendingChangeJson: Prisma.JsonNull, pendingChangeHash: null, rejectedReason: reason!.trim() };
  const updated = await p.semenServiceTemplate.update({ where: { id: row.id }, data, select: { id: true, approvalStatus: true, rejectedReason: true } });
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: `SEMEN_PRICING_${decision}`, targetType: 'SemenServiceTemplate', targetId: row.id, reason: reason ?? null, ...(request ? { request } : {}) });
  return { ok: true as const, value: updated };
}
