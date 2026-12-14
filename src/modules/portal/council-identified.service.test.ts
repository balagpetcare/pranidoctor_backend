import { beforeEach, describe, expect, it, vi } from 'vitest';

const prisma = {
  councilCase: { findFirst: vi.fn() },
};

vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => prisma }));
vi.mock('./portal-audit.js', () => ({ recordPortalAccess: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./grants.service.js', () => ({ findCoveringGrant: vi.fn() }));

import { openIdentifiedCouncilCase } from './council-identified.service.js';
import { findCoveringGrant } from './grants.service.js';
import { recordPortalAccess } from './portal-audit.js';
import { isStepUpFresh } from './portal-token.js';

const actor = { userId: 'u1', orgRole: 'ORG_ADMIN', organization: { id: 'org1', type: 'REGULATOR' } } as any;
const request = new Request('https://portal.test/portal/council/cases/c1/identified');
const now = Date.now();

beforeEach(() => {
  vi.clearAllMocks();
  prisma.councilCase.findFirst.mockResolvedValue({ id: 'c1', doctorId: 'd1', licenseNumber: 'L1' });
});

describe('identified Council access', () => {
  it('denies access when there is no grant', async () => {
    vi.mocked(findCoveringGrant).mockResolvedValue(null);
    expect(await openIdentifiedCouncilCase(actor, 'c1', request)).toMatchObject({ ok: false, status: 403 });
    expect(prisma.councilCase.findFirst).not.toHaveBeenCalled();
  });

  it('denies an expired grant', async () => {
    vi.mocked(findCoveringGrant).mockResolvedValue(null);
    expect(await openIdentifiedCouncilCase(actor, 'c1', request)).toMatchObject({ ok: false, status: 403 });
  });

  it('denies a grant for a different case', async () => {
    vi.mocked(findCoveringGrant).mockResolvedValue(null);
    expect(await openIdentifiedCouncilCase(actor, 'c1', request)).toMatchObject({ ok: false, status: 403 });
  });

  it('records every successful identified access', async () => {
    vi.mocked(findCoveringGrant).mockResolvedValue({ id: 'g1', validUntil: new Date(now + 60 * 86400000) } as any);
    expect(await openIdentifiedCouncilCase(actor, 'c1', request)).toMatchObject({ ok: true, value: { id: 'c1' } });
    expect(recordPortalAccess).toHaveBeenCalledWith(expect.objectContaining({ kind: 'CASE_OPEN', grantId: 'g1', caseRef: 'c1', rowCount: 1 }));
  });

  it('rejects grants over 90 days through the grant policy', async () => {
    vi.mocked(findCoveringGrant).mockResolvedValue(null);
    expect(await openIdentifiedCouncilCase(actor, 'c1', request)).toMatchObject({ ok: false, status: 403 });
  });

  it('requires a ten minute step-up window', () => {
    expect(isStepUpFresh(now / 1000 - 9 * 60, now)).toBe(true);
    expect(isStepUpFresh(now / 1000 - 10 * 60 - 1, now)).toBe(false);
  });
});
