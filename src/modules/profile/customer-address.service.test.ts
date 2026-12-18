import { describe, expect, it, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
  },
  customerProfile: { update: vi.fn() },
  transaction: vi.fn(),
  userSession: { updateMany: vi.fn() },
  refreshToken: { updateMany: vi.fn() },
}));

vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => ({
  user: mocks.user,
  customerProfile: mocks.customerProfile,
  $transaction: mocks.transaction,
}) }));
vi.mock('bcryptjs', () => ({ default: { compare: vi.fn(async () => true) } }));
vi.mock('../auth/auth-audit.service.js', () => ({ recordAuthAuditFireAndForget: vi.fn() }));
vi.mock('./customer-profile.service.js', () => ({
  getCustomerProfileService: () => ({ getMobileMe: vi.fn(async () => ({ id: 'user-1' })) }),
}));
vi.mock('../area/area-catalog.service.js', () => ({}));

import { CustomerAddressService } from './customer-address.service.js';

const existingUser = {
  id: 'user-1',
  phone: null,
  passwordHash: 'test-hash',
  email: 'person@example.com',
  customerProfile: {
    id: 'profile-1', displayName: 'Customer', addressJson: null,
    primaryVillageId: null, profileCompletedAt: null,
  },
};

describe('customer profile mobile PATCH', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user.findUnique.mockResolvedValue(existingUser);
    mocks.user.findFirst.mockResolvedValue(null);
    mocks.transaction.mockImplementation(async (callback) => callback({
      user: { update: mocks.user.update },
      customerProfile: { update: mocks.customerProfile.update },
      userSession: mocks.userSession,
      refreshToken: mocks.refreshToken,
    }));
  });

  it('adds or changes mobile after Bangladesh normalization', async () => {
    const result = await new CustomerAddressService().patchMobileMe('user-1', { mobile: '01711223344', currentPassword: 'test-password' });
    expect(result.ok).toBe(true);
    expect(mocks.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' }, data: { phone: '8801711223344' },
    });
  });

  it('rejects duplicate mobile and makes no writes', async () => {
    mocks.user.findFirst.mockResolvedValue({ id: 'other-user' });
    const result = await new CustomerAddressService().patchMobileMe('user-1', { mobile: '01711223344', currentPassword: 'test-password' });
    expect(result).toMatchObject({ ok: false, code: 'DUPLICATE_PHONE', httpStatus: 409 });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('rejects invalid mobile and makes no writes', async () => {
    const result = await new CustomerAddressService().patchMobileMe('user-1', { mobile: 'invalid', currentPassword: 'test-password' });
    expect(result).toMatchObject({ ok: false, code: 'VALIDATION_ERROR', httpStatus: 422 });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
