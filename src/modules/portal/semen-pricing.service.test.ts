import { beforeEach, describe, expect, it, vi } from 'vitest';
const prisma = { semenServiceTemplate: { findUnique: vi.fn(), update: vi.fn() } };
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => prisma }));
vi.mock('./portal-audit.js', () => ({ recordAdminAudit: vi.fn().mockResolvedValue(undefined) }));
import { reviewSemenPricing, submitSemenPricing } from './semen-pricing.service.js';
const pending = { id: 't1', approvalStatus: 'PENDING_REVIEW', submittedById: 'maker', pendingChangeJson: { basePrice: 100, availability: true }, pendingChangeHash: '' };
beforeEach(() => { vi.clearAllMocks(); prisma.semenServiceTemplate.findUnique.mockResolvedValue({ id: 't1', approvalStatus: 'APPROVED', submittedById: null }); prisma.semenServiceTemplate.update.mockResolvedValue({ id: 't1', approvalStatus: 'PENDING_REVIEW' }); });
describe('semen pricing maker checker', () => {
  it('submits a pending change', async () => { const r = await submitSemenPricing({ id: 'maker', role: 'ADMIN' }, 't1', { basePrice: 100, availability: true }); expect(r).toMatchObject({ ok: true, value: { approvalStatus: 'PENDING_REVIEW' } }); });
  it('denies self review and rejects missing reason', async () => { prisma.semenServiceTemplate.findUnique.mockResolvedValue({ ...pending, pendingChangeHash: 'bad' }); expect(await reviewSemenPricing({ id: 'maker', role: 'ADMIN' }, 't1', 'APPROVE')).toMatchObject({ ok: false, code: 'SELF_REVIEW_DENIED' }); prisma.semenServiceTemplate.findUnique.mockResolvedValue({ ...pending, pendingChangeHash: 'bad' }); expect(await reviewSemenPricing({ id: 'reviewer', role: 'ADMIN' }, 't1', 'REJECT')).toMatchObject({ ok: false, code: 'HASH_MISMATCH' }); });
});
