import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  const tx = {
    payoutBatch: { update: vi.fn() },
    partnerPayout: { update: vi.fn(), count: vi.fn(), deleteMany: vi.fn() },
    partnerPayoutItem: { deleteMany: vi.fn() },
    adminAuditEvent: { create: vi.fn() },
  };
  const prisma = {
    payoutBatch: { findUnique: vi.fn() },
    partnerPayout: { findMany: vi.fn() },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { tx, prisma, settings: vi.fn() };
});

vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => m.prisma }));
vi.mock('./settings.service.js', () => ({ getSettings: m.settings }));
vi.mock('./account.service.js', () => ({ revealNumber: () => '01712345678' }));

import { approveBatch, importResults } from './batch.service.js';

const actor = { id: 'admin-2', role: 'ADMIN' };
const draft = { id: 'b1', status: 'DRAFT', createdByAdminId: 'admin-1', scheduledFor: new Date('2027-01-05T04:00:00Z'), totalBdt: 100, partnerCount: 1 };
const goodAccount = { status: 'APPROVED', removedAt: null, usableFrom: new Date('2026-12-20T00:00:00Z') };

beforeEach(() => {
  vi.clearAllMocks();
  m.settings.mockResolvedValue({ emergencyStop: false, holidays: [] });
});

describe('approveBatch', () => {
  it('lets a second person approve', async () => {
    m.prisma.payoutBatch.findUnique.mockResolvedValue(draft);
    m.prisma.partnerPayout.findMany.mockResolvedValue([{ id: 'p1', account: goodAccount }]);
    expect(await approveBatch(actor, 'b1')).toMatchObject({ ok: true, data: { status: 'APPROVED' } });
    expect(m.tx.adminAuditEvent.create).toHaveBeenCalledTimes(1);
  });
  it('refuses the person who prepared it', async () => {
    m.prisma.payoutBatch.findUnique.mockResolvedValue(draft);
    const r = await approveBatch({ id: 'admin-1', role: 'ADMIN' }, 'b1');
    expect(r).toMatchObject({ ok: false, code: 'SAME_PERSON' });
    expect(m.tx.payoutBatch.update).not.toHaveBeenCalled();
  });
  it('accepts any admin for a batch the system prepared', async () => {
    m.prisma.payoutBatch.findUnique.mockResolvedValue({ ...draft, createdByAdminId: null });
    m.prisma.partnerPayout.findMany.mockResolvedValue([]);
    expect((await approveBatch({ id: 'admin-1', role: 'ADMIN' }, 'b1')).ok).toBe(true);
  });
  it('refuses when an account changed after the draft', async () => {
    m.prisma.payoutBatch.findUnique.mockResolvedValue(draft);
    m.prisma.partnerPayout.findMany.mockResolvedValue([{ id: 'p1', account: { ...goodAccount, removedAt: new Date() } }, { id: 'p2', account: null }]);
    expect(await approveBatch(actor, 'b1')).toMatchObject({ ok: false, code: 'ACCOUNT_CHANGED' });
  });
  it('refuses while the emergency stop is on, and for a batch that is not a draft', async () => {
    m.settings.mockResolvedValue({ emergencyStop: true, holidays: [] });
    expect(await approveBatch(actor, 'b1')).toMatchObject({ ok: false, code: 'STOPPED' });
    m.settings.mockResolvedValue({ emergencyStop: false, holidays: [] });
    m.prisma.payoutBatch.findUnique.mockResolvedValue({ ...draft, status: 'APPROVED' });
    expect(await approveBatch(actor, 'b1')).toMatchObject({ ok: false, code: 'NOT_DRAFT' });
  });
});

describe('importResults', () => {
  const exported = { id: 'b1', status: 'EXPORTED' };
  it('marks paid and failed, frees the money of a failed one, and skips what was already handled', async () => {
    m.prisma.payoutBatch.findUnique.mockResolvedValue(exported);
    m.prisma.partnerPayout.findMany.mockResolvedValue([
      { id: 'p1', reference: 'PD-202612-0001', status: 'READY' },
      { id: 'p2', reference: 'PD-202612-0002', status: 'READY' },
      { id: 'p3', reference: 'PD-202612-0003', status: 'PAID' },
    ]);
    m.tx.partnerPayout.count.mockResolvedValue(0);
    const r = await importResults(actor, 'b1', [
      { reference: 'PD-202612-0001', status: 'PAID', bankRef: 'TX1' },
      { reference: 'PD-202612-0002', status: 'FAILED', reason: 'closed wallet' },
      { reference: 'PD-202612-0003', status: 'PAID' },
      { reference: 'PD-202612-9999', status: 'PAID' },
    ]);
    expect(r).toMatchObject({ ok: true, data: { paid: 1, failed: 1, skipped: 1, unknown: ['PD-202612-9999'], batchDone: true } });
    expect(m.tx.partnerPayoutItem.deleteMany).toHaveBeenCalledWith({ where: { payoutId: 'p2' } });
    expect(m.tx.payoutBatch.update).toHaveBeenCalledWith({ where: { id: 'b1' }, data: { status: 'DONE' } });
  });
  it('does not finish the batch while something is still unpaid', async () => {
    m.prisma.payoutBatch.findUnique.mockResolvedValue(exported);
    m.prisma.partnerPayout.findMany.mockResolvedValue([{ id: 'p1', reference: 'PD-202612-0001', status: 'READY' }]);
    m.tx.partnerPayout.count.mockResolvedValue(1);
    const r = await importResults(actor, 'b1', [{ reference: 'PD-202612-0042', status: 'PAID' }]);
    expect(r).toMatchObject({ ok: true, data: { paid: 0, batchDone: false } });
    expect(m.tx.payoutBatch.update).not.toHaveBeenCalled();
  });
  it('needs the file to have been downloaded first', async () => {
    m.prisma.payoutBatch.findUnique.mockResolvedValue({ id: 'b1', status: 'APPROVED' });
    expect(await importResults(actor, 'b1', [])).toMatchObject({ ok: false, code: 'NOT_EXPORTED' });
  });
});
