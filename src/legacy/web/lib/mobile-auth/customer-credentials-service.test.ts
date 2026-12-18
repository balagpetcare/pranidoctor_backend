import { describe, expect, it, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: {
    findFirst: vi.fn(),
    create: vi.fn(),
  },
}));

vi.mock('@/lib/prisma', () => ({ prisma: { user: mocks.user } }));
vi.mock('bcryptjs', () => ({ default: { hash: vi.fn(async () => 'hashed') } }));

import { registerCustomerWithPassword, serializeAuthUser } from './customer-credentials-service.js';

describe('customer password registration identifiers', () => {
  beforeEach(() => vi.clearAllMocks());

  it('accepts email-only registration without manufacturing a phone or email', async () => {
    mocks.user.findFirst.mockResolvedValue(null);
    mocks.user.create.mockResolvedValue({ id: 'new-user' });

    const result = await registerCustomerWithPassword({
      name: 'Customer',
      rawEmail: 'Person@Example.com',
      rawMobile: undefined,
      password: 'secret123',
    });

    expect(result).toEqual({ ok: true, userId: 'new-user' });
    expect(mocks.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ email: 'person@example.com', phone: null }),
    }));
  });

  it('rejects registration without either identifier before database access', async () => {
    const result = await registerCustomerWithPassword({
      name: 'Customer', rawEmail: '', rawMobile: '', password: 'secret123',
    });
    expect(result).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    expect(mocks.user.findFirst).not.toHaveBeenCalled();
  });

  it('stores a reserved internal email for phone-only registration', async () => {
    mocks.user.findFirst.mockResolvedValue(null);
    mocks.user.create.mockResolvedValue({ id: 'new-user' });
    const result = await registerCustomerWithPassword({
      name: 'Customer', rawMobile: '01712345678', password: 'secret123',
    });
    expect(result).toEqual({ ok: true, userId: 'new-user' });
    expect(mocks.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        phone: '8801712345678',
        email: '8801712345678@mobile-register.pranidoctor.internal',
      }),
    }));
    expect(serializeAuthUser({
      id: 'new-user',
      email: '8801712345678@mobile-register.pranidoctor.internal',
      phone: '8801712345678',
      customerProfile: { displayName: 'Customer' },
    }).email).toBeNull();
  });

  it('rejects a reserved phone alias already in use', async () => {
    mocks.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'legacy' });
    const result = await registerCustomerWithPassword({
      name: 'Customer', rawMobile: '01712345678', password: 'secret123',
    });
    expect(result).toMatchObject({ ok: false, code: 'DUPLICATE_PHONE' });
    expect(mocks.user.create).not.toHaveBeenCalled();
  });

  it('keeps internal legacy registration addresses hidden from responses', () => {
    expect(serializeAuthUser({
      id: 'legacy', email: '8801711223344@mobile-register.pranidoctor.internal',
      phone: '8801711223344', customerProfile: { displayName: 'Customer' },
    }).email).toBeNull();
  });
});
