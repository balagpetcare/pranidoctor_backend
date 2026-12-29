import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const tx = { providerServiceOffering: { update: vi.fn() }, adminAuditEvent: { create: vi.fn() } };
  return { tx, providerServiceOffering: { findUnique: vi.fn() }, $transaction: vi.fn(), record: vi.fn() };
});
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
vi.mock('./doctor-review-notifications.js', () => ({ recordProviderServiceDecision: db.record }));
import { adminUpdateOffering } from './service-admin.service.js';

describe('service moderation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.providerServiceOffering.findUnique.mockResolvedValue({ id: 'service', isActive: true, adminHidden: false });
    db.$transaction.mockImplementation(async fn => fn(db.tx));
  });

  it('requires a reason to block or deactivate a service', async () => {
    expect(await adminUpdateOffering('service', { adminHidden: true }, 'admin')).toMatchObject({ ok: false, httpStatus: 422 });
    expect(await adminUpdateOffering('service', { isActive: false }, 'admin')).toMatchObject({ ok: false, httpStatus: 422 });
    expect(db.tx.providerServiceOffering.update).not.toHaveBeenCalled();
  });

  it('records only the selected service and the administrator reason', async () => {
    expect(await adminUpdateOffering('service', { adminHidden: true }, 'admin', 'Evidence requires review')).toEqual({ ok: true });
    expect(db.tx.providerServiceOffering.update).toHaveBeenCalledWith({ where: { id: 'service' }, data: { adminHidden: true } });
    expect(db.record).toHaveBeenCalledWith(db.tx, 'service', 'service', 'suspend', 'admin', 'Evidence requires review');
  });

  it('changes and audits the call-now fee of online consultations only', async () => {
    db.providerServiceOffering.findUnique.mockResolvedValue({ id: 'service', mode: 'HOME_VISIT', priceBdt: 500, instantPriceBdt: null });
    expect(await adminUpdateOffering('service', { instantPriceBdt: 900 }, 'admin')).toMatchObject({ ok: false, code: 'INSTANT_FEE_NOT_ALLOWED' });
    db.providerServiceOffering.findUnique.mockResolvedValue({ id: 'service', mode: 'ONLINE_CONSULTATION', priceBdt: 500, instantPriceBdt: 800 });
    expect(await adminUpdateOffering('service', { instantPriceBdt: 900 }, 'admin')).toEqual({ ok: true });
    expect(db.tx.adminAuditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      beforeJson: { priceBdt: 500, instantPriceBdt: 800 }, afterJson: { priceBdt: 500, instantPriceBdt: 900 },
    }) });
  });
});
