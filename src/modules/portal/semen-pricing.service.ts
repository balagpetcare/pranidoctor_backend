/**
 * Price and availability changes on a semen service listing, and the second-admin review that lets them through.
 *
 * The submission itself never touched the live price — it parked the change in `pendingChangeJson`, hashed it,
 * and put the listing into `PENDING_REVIEW`. The approve path then cleared the pending JSON, set `APPROVED` and
 * wrote **nothing**: the approved price was thrown away, so a company could submit the same change every day and
 * the catalogue would never move. Approval now applies the change it reviewed, and the hash is re-checked first
 * so what lands is what the reviewer saw.
 */
import { createHash } from 'node:crypto';

import { z } from 'zod';

import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { recordAdminAudit } from './portal-audit.js';

const inputSchema = z
  .object({
    basePrice: z.number().positive(),
    offerPrice: z.number().positive().optional(),
    discountPercent: z.number().min(0).max(100).optional(),
    availability: z.boolean(),
  })
  .refine((v) => !(v.offerPrice !== undefined && v.discountPercent !== undefined), 'Choose offer price or discount, not both');

const hash = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const fail = (status: number, code: string, message: string) => ({ ok: false as const, status, code, message });

type PendingChange = z.infer<typeof inputSchema>;

export async function submitSemenPricing(actor: { id: string; role: string }, templateId: string, input: unknown, request?: Request) {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') return fail(403, 'FORBIDDEN', 'Admin access required.');
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', 'Invalid pricing or availability.');

  const prisma = getPrisma();
  const row = await prisma.semenServiceTemplate.findUnique({
    where: { id: templateId },
    select: { id: true, approvalStatus: true, submittedById: true },
  });
  if (!row) return fail(404, 'NOT_FOUND', 'Template not found.');

  const pendingChange = { ...parsed.data };
  const pendingChangeHash = hash(pendingChange);
  const updated = await prisma.semenServiceTemplate.update({
    where: { id: row.id },
    data: { pendingChangeJson: pendingChange, pendingChangeHash, approvalStatus: 'PENDING_REVIEW', submittedById: actor.id },
    select: { id: true, approvalStatus: true, pendingChangeHash: true },
  });
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SEMEN_PRICING_SUBMIT',
    targetType: 'SemenServiceTemplate',
    targetId: row.id,
    after: { pendingChangeHash, pendingChange },
    ...(request ? { request } : {}),
  });
  return { ok: true as const, value: updated };
}

/** The change a reviewer approved, written to the columns the catalogue actually reads. */
function applyPending(pending: PendingChange): Prisma.SemenServiceTemplateUncheckedUpdateInput {
  return {
    defaultBasePrice: new Prisma.Decimal(pending.basePrice),
    defaultOfferPrice: pending.offerPrice === undefined ? null : new Prisma.Decimal(pending.offerPrice),
    defaultDiscountPercent: pending.discountPercent === undefined ? null : new Prisma.Decimal(pending.discountPercent),
    isActive: pending.availability,
  };
}

export async function reviewSemenPricing(
  actor: { id: string; role: string },
  templateId: string,
  decision: 'APPROVE' | 'REJECT',
  reason?: string,
  request?: Request,
) {
  if (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN') return fail(403, 'FORBIDDEN', 'Admin access required.');

  const prisma = getPrisma();
  const row = await prisma.semenServiceTemplate.findUnique({
    where: { id: templateId },
    select: { id: true, submittedById: true, pendingChangeJson: true, pendingChangeHash: true, approvalStatus: true },
  });
  if (!row) return fail(404, 'NOT_FOUND', 'Template not found.');
  if (row.submittedById === actor.id) return fail(409, 'SELF_REVIEW_DENIED', 'A different admin must review the submission.');
  if (row.approvalStatus !== 'PENDING_REVIEW' || !row.pendingChangeJson || !row.pendingChangeHash) {
    return fail(409, 'NO_PENDING_CHANGE', 'No pending change.');
  }
  if (hash(row.pendingChangeJson) !== row.pendingChangeHash) return fail(409, 'HASH_MISMATCH', 'Pending change hash mismatch.');
  if (decision === 'REJECT' && !reason?.trim()) return fail(422, 'REASON_REQUIRED', 'Rejection reason required.');

  if (decision === 'REJECT') {
    const rejected = await prisma.semenServiceTemplate.update({
      where: { id: row.id },
      data: {
        approvalStatus: 'REJECTED',
        pendingChangeJson: Prisma.JsonNull,
        pendingChangeHash: null,
        rejectedReason: reason!.trim(),
      },
      select: { id: true, approvalStatus: true, rejectedReason: true },
    });
    await recordAdminAudit({
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'SEMEN_PRICING_REJECT',
      targetType: 'SemenServiceTemplate',
      targetId: row.id,
      reason: reason!.trim(),
      ...(request ? { request } : {}),
    });
    return { ok: true as const, value: rejected };
  }

  // The hash matched, so this is the exact document the reviewer was shown — but it was validated on the way in,
  // and a stored row can predate the schema, so it is validated again before it becomes the live price.
  const pending = inputSchema.safeParse(row.pendingChangeJson);
  if (!pending.success) return fail(409, 'PENDING_CHANGE_INVALID', 'The pending change is no longer valid.');

  const approved = await prisma.semenServiceTemplate.update({
    where: { id: row.id },
    data: {
      ...applyPending(pending.data),
      approvalStatus: 'APPROVED',
      pendingChangeJson: Prisma.JsonNull,
      pendingChangeHash: null,
      rejectedReason: null,
      approvedById: actor.id,
      approvedAt: new Date(),
    },
    select: { id: true, approvalStatus: true, rejectedReason: true, defaultBasePrice: true, defaultOfferPrice: true, defaultDiscountPercent: true, isActive: true },
  });
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SEMEN_PRICING_APPROVE',
    targetType: 'SemenServiceTemplate',
    targetId: row.id,
    before: { approvalStatus: row.approvalStatus },
    after: {
      approvalStatus: approved.approvalStatus,
      basePrice: Number(approved.defaultBasePrice),
      offerPrice: approved.defaultOfferPrice === null ? null : Number(approved.defaultOfferPrice),
      discountPercent: approved.defaultDiscountPercent === null ? null : Number(approved.defaultDiscountPercent),
      availability: approved.isActive,
    },
    ...(request ? { request } : {}),
  });
  return { ok: true as const, value: approved };
}
