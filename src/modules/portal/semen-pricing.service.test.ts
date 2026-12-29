/**
 * The maker-checker on semen pricing, including the half that used to do nothing.
 *
 * A submission parked the change in `pendingChangeJson` and hashed it; approval then cleared the JSON, set
 * `APPROVED` and wrote no price at all, so a company could resubmit the same change every day and the catalogue
 * never moved. These tests pin the price landing on the columns the catalogue reads, and pin the refusals that keep
 * a reviewer from approving something other than what they were shown.
 */
import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const prisma = { semenServiceTemplate: { findUnique: vi.fn(), update: vi.fn() } };
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => prisma }));
vi.mock('./portal-audit.js', () => ({ recordAdminAudit: vi.fn().mockResolvedValue(undefined) }));

import { reviewSemenPricing, submitSemenPricing } from './semen-pricing.service.js';

const change = { basePrice: 100, offerPrice: 90, availability: true };
const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const pending = {
  id: 't1',
  approvalStatus: 'PENDING_REVIEW',
  submittedById: 'maker',
  pendingChangeJson: change,
  pendingChangeHash: hashOf(change),
};

beforeEach(() => {
  vi.clearAllMocks();
  prisma.semenServiceTemplate.findUnique.mockResolvedValue({ id: 't1', approvalStatus: 'APPROVED', submittedById: null });
  prisma.semenServiceTemplate.update.mockResolvedValue({ id: 't1', approvalStatus: 'PENDING_REVIEW' });
});

describe('semen pricing maker checker', () => {
  it('parks a submission without touching the live price', async () => {
    const r = await submitSemenPricing({ id: 'maker', role: 'ADMIN' }, 't1', change);

    expect(r).toMatchObject({ ok: true, value: { approvalStatus: 'PENDING_REVIEW' } });
    const data = prisma.semenServiceTemplate.update.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({
      approvalStatus: 'PENDING_REVIEW',
      pendingChangeHash: hashOf(change),
      submittedById: 'maker',
    });
    // The live catalogue columns are not in the write at all — that is what makes approval meaningful.
    expect(data).not.toHaveProperty('defaultBasePrice');
    expect(data).not.toHaveProperty('isActive');
  });

  it('applies the reviewed change on approval', async () => {
    prisma.semenServiceTemplate.findUnique.mockResolvedValue(pending);
    prisma.semenServiceTemplate.update.mockResolvedValue({
      id: 't1',
      approvalStatus: 'APPROVED',
      rejectedReason: null,
      defaultBasePrice: 100,
      defaultOfferPrice: 90,
      defaultDiscountPercent: null,
      isActive: true,
    });

    const r = await reviewSemenPricing({ id: 'reviewer', role: 'ADMIN' }, 't1', 'APPROVE');

    expect(r).toMatchObject({ ok: true, value: { approvalStatus: 'APPROVED' } });
    const data = prisma.semenServiceTemplate.update.mock.calls[0]?.[0].data;
    expect(Number(data.defaultBasePrice)).toBe(100);
    expect(Number(data.defaultOfferPrice)).toBe(90);
    expect(data.defaultDiscountPercent).toBeNull();
    expect(data.isActive).toBe(true);
    expect(data.approvalStatus).toBe('APPROVED');
    expect(data.pendingChangeHash).toBeNull();
    expect(data.approvedById).toBe('reviewer');
  });

  it('refuses a delivery that no longer matches the hash', async () => {
    prisma.semenServiceTemplate.findUnique.mockResolvedValue({ ...pending, pendingChangeJson: { ...change, basePrice: 1 } });

    expect(await reviewSemenPricing({ id: 'reviewer', role: 'ADMIN' }, 't1', 'APPROVE')).toMatchObject({
      ok: false,
      code: 'HASH_MISMATCH',
    });
    expect(prisma.semenServiceTemplate.update).not.toHaveBeenCalled();
  });

  it('refuses a stored change that is no longer valid, even when the hash matches it', async () => {
    const broken = { basePrice: -5, availability: true };
    prisma.semenServiceTemplate.findUnique.mockResolvedValue({
      ...pending,
      pendingChangeJson: broken,
      pendingChangeHash: hashOf(broken),
    });

    expect(await reviewSemenPricing({ id: 'reviewer', role: 'ADMIN' }, 't1', 'APPROVE')).toMatchObject({
      ok: false,
      code: 'PENDING_CHANGE_INVALID',
    });
    expect(prisma.semenServiceTemplate.update).not.toHaveBeenCalled();
  });

  it('denies self review, and a review with nothing pending', async () => {
    prisma.semenServiceTemplate.findUnique.mockResolvedValue({ ...pending, submittedById: 'reviewer' });
    expect(await reviewSemenPricing({ id: 'reviewer', role: 'ADMIN' }, 't1', 'APPROVE')).toMatchObject({
      ok: false,
      code: 'SELF_REVIEW_DENIED',
    });

    prisma.semenServiceTemplate.findUnique.mockResolvedValue({ ...pending, pendingChangeJson: null });
    expect(await reviewSemenPricing({ id: 'reviewer', role: 'ADMIN' }, 't1', 'APPROVE')).toMatchObject({
      ok: false,
      code: 'NO_PENDING_CHANGE',
    });
  });

  it('rejects with a reason, and requires one', async () => {
    prisma.semenServiceTemplate.findUnique.mockResolvedValue(pending);

    expect(await reviewSemenPricing({ id: 'reviewer', role: 'ADMIN' }, 't1', 'REJECT')).toMatchObject({
      ok: false,
      code: 'REASON_REQUIRED',
    });

    prisma.semenServiceTemplate.update.mockResolvedValue({ id: 't1', approvalStatus: 'REJECTED', rejectedReason: 'wrong price' });
    const r = await reviewSemenPricing({ id: 'reviewer', role: 'ADMIN' }, 't1', 'REJECT', 'wrong price');
    expect(r).toMatchObject({ ok: true, value: { approvalStatus: 'REJECTED' } });
    const data = prisma.semenServiceTemplate.update.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({ approvalStatus: 'REJECTED', rejectedReason: 'wrong price', pendingChangeHash: null });
    expect(data).not.toHaveProperty('defaultBasePrice');
  });
});
