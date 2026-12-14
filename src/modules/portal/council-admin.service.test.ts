import { beforeEach, describe, expect, it, vi } from 'vitest';

const prisma = {
  councilCase: { findUnique: vi.fn(), update: vi.fn() },
  doctorProfile: { update: vi.fn(), findUnique: vi.fn() },
  notification: { create: vi.fn() },
};
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => prisma }));
vi.mock('./portal-audit.js', () => ({ recordAdminAudit: vi.fn().mockResolvedValue(undefined) }));
import { executeCouncilRecommendation } from './council-admin.service.js';
import { recordAdminAudit } from './portal-audit.js';

const req = new Request('https://admin.test');
const base = { id: 'case-1', doctorId: 'doctor-1', recommendation: 'WARNING', status: 'RECOMMENDATION_MADE' };
const updated = { id: 'case-1', status: 'ENFORCED', enforcementOutcome: 'WARNING', enforcedById: 'admin', enforcedAt: new Date() };
beforeEach(() => { vi.clearAllMocks(); prisma.councilCase.findUnique.mockResolvedValue(base); prisma.councilCase.update.mockResolvedValue(updated); prisma.doctorProfile.findUnique.mockResolvedValue({ userId: 'doctor-user' }); prisma.notification.create.mockResolvedValue({}); });

describe('Council enforcement policy', () => {
  it('denies non-admin and support roles', async () => {
    for (const role of ['SUPPORT', 'ORG_ADMIN', 'COUNCIL']) expect(await executeCouncilRecommendation({ id: 'x', role }, 'case-1', 'A sufficiently detailed reason', req)).toMatchObject({ ok: false, status: 403 });
  });
  it('requires a reason', async () => { expect(await executeCouncilRecommendation({ id: 'a', role: 'ADMIN' }, 'case-1', 'short', req)).toMatchObject({ ok: false, status: 422 }); });
  it('WARNING notifies doctor without changing doctor status and audits', async () => {
    await executeCouncilRecommendation({ id: 'a', role: 'ADMIN' }, 'case-1', 'Detailed warning reason', req);
    expect(prisma.doctorProfile.update).not.toHaveBeenCalled(); expect(prisma.notification.create).toHaveBeenCalled(); expect(recordAdminAudit).toHaveBeenCalledWith(expect.objectContaining({ reason: 'Detailed warning reason' }));
  });
  it('DISMISS closes the case without changing doctor status', async () => {
    prisma.councilCase.findUnique.mockResolvedValue({ ...base, recommendation: 'DISMISS' }); prisma.councilCase.update.mockResolvedValue({ ...updated, status: 'DISMISSED' });
    const r = await executeCouncilRecommendation({ id: 'a', role: 'SUPER_ADMIN' }, 'case-1', 'Detailed dismissal reason', req);
    expect(r).toMatchObject({ ok: true }); expect(prisma.doctorProfile.update).not.toHaveBeenCalled(); expect(prisma.councilCase.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'DISMISSED' }) }));
  });
  it('SUSPENDED changes status only for an admin and leaves an enforced terminal case', async () => {
    prisma.councilCase.findUnique.mockResolvedValue({ ...base, recommendation: 'SUSPEND' }); prisma.councilCase.update.mockResolvedValue({ ...updated, status: 'ENFORCED', enforcementOutcome: 'SUSPENDED' });
    const r = await executeCouncilRecommendation({ id: 'a', role: 'ADMIN' }, 'case-1', 'Detailed suspension reason', req);
    expect(r).toMatchObject({ ok: true, value: { status: 'ENFORCED' } }); expect(prisma.doctorProfile.update).toHaveBeenCalledWith(expect.objectContaining({ data: { providerStatus: 'SUSPENDED' } }));
  });
});
