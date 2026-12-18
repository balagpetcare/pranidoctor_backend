import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../../generated/prisma/index.js';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), findMany: vi.fn() },
  healthWorkerProfile: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  aiTechnicianService: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  aiTechnicianProfile: { findUnique: vi.fn(), findMany: vi.fn() },
  legacyProviderServiceReview: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  adminAuditEvent: { create: vi.fn() }, notification: { create: vi.fn(), createMany: vi.fn() },
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
Object.assign(db, { $transaction: (fn: (tx: Prisma.TransactionClient) => unknown) => fn(db as unknown as Prisma.TransactionClient) });
import { aiServiceSnapshot, decideLegacyReview, listLegacyReviews, stageHealthServices, submitAiServicePatch } from './legacy-service-review.service.js';
import { healthSnapshotSchema, snapshotHash } from './legacy-service-review.rules.js';

const services = [{ code: 's1', name: 'Dressing', feeBdt: null, active: true }];
const live = { services: ['Previous'] };
const review = { id: 'review', source: 'HEALTH_WORKER', sourceId: 'worker', providerId: 'worker', payload: { services },
  baselineHash: snapshotHash(live), status: 'PENDING', revision: 2 };
const aiRow = { id: 'ai-service', aiTechnicianId: 'tech', title: 'Insemination', animalType: 'CATTLE', breedOrSemenType: null,
  description: null, basePrice: '500', semenPrice: null, aiServiceCharge: null, visitFee: null, emergencyFee: null,
  offerPrice: null, discountPercent: null, repeatServicePolicy: null, followUpIncluded: false, technicianServiceNote: null,
  isAvailable: true, status: 'ACTIVE', updatedAt: new Date() };
const aiSnapshot = aiServiceSnapshot(aiRow as never);
const aiReview = { ...review, source: 'AI_TECHNICIAN', sourceId: 'ai-service', providerId: 'tech',
  payload: { ...aiSnapshot, basePrice: '600' }, baselineHash: snapshotHash({ snapshot: aiSnapshot, status: 'ACTIVE' }) };
beforeEach(() => {
  vi.resetAllMocks();
  db.user.findUnique.mockResolvedValue({ role: 'ADMIN' });
  db.user.findMany.mockResolvedValue([{ id: 'admin' }]);
  db.legacyProviderServiceReview.findUnique.mockResolvedValue(review);
  db.legacyProviderServiceReview.updateMany.mockResolvedValue({ count: 1 });
  db.healthWorkerProfile.findUnique.mockResolvedValue({ id: 'worker', userId: 'user', servicesJson: live, providerStatus: 'ACTIVE', updatedAt: new Date() });
  db.healthWorkerProfile.updateMany.mockResolvedValue({ count: 1 });
});

describe('legacy service review', () => {
  it('hashes JSON independent of object key order and preserves missing fees', () => {
    expect(snapshotHash({ a: 1, b: 2 })).toBe(snapshotHash({ b: 2, a: 1 }));
    expect(healthSnapshotSchema.parse({ services }).services[0]?.feeBdt).toBeNull();
  });
  it('stages a health worker submission without changing published services', async () => {
    db.legacyProviderServiceReview.findUnique.mockResolvedValue(null);
    db.legacyProviderServiceReview.create.mockResolvedValue({ id: 'new' });
    await stageHealthServices(db as unknown as Prisma.TransactionClient, 'worker', services, 'PARTNER_SUBMISSION');
    expect(db.legacyProviderServiceReview.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PENDING', baselineHash: snapshotHash(live) }) }));
    expect(db.healthWorkerProfile.updateMany).not.toHaveBeenCalled();
    expect(db.notification.createMany).toHaveBeenCalled();
  });
  it('publishes only the reviewed revision and records the decision', async () => {
    expect(await decideLegacyReview('review', 2, 'approve', undefined, 'admin')).toEqual({ ok: true });
    expect(db.healthWorkerProfile.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { servicesJson: { services } } }));
    expect(db.adminAuditEvent.create).toHaveBeenCalled();
    expect(db.notification.create).toHaveBeenCalled();
  });
  it('rejects a proposal without altering the existing publication', async () => {
    expect(await decideLegacyReview('review', 2, 'reject', 'Clarify scope', 'admin')).toEqual({ ok: true });
    expect(db.healthWorkerProfile.updateMany).not.toHaveBeenCalled();
  });
  it('blocks stale approvals and unauthorized reviewers', async () => {
    expect(await decideLegacyReview('review', 1, 'approve', undefined, 'admin')).toMatchObject({ code: 'REVIEW_CONFLICT' });
    db.user.findUnique.mockResolvedValue({ role: 'CUSTOMER' });
    expect(await decideLegacyReview('review', 2, 'approve', undefined, 'customer')).toMatchObject({ code: 'FORBIDDEN' });
    expect(db.healthWorkerProfile.updateMany).not.toHaveBeenCalled();
  });
  it('allows closing a stale proposal without overwriting the newer source', async () => {
    db.healthWorkerProfile.findUnique.mockResolvedValue({ id: 'worker', userId: 'user', servicesJson: { services: ['Changed'] }, providerStatus: 'ACTIVE' });
    expect(await decideLegacyReview('review', 2, 'approve', undefined, 'admin')).toMatchObject({ code: 'SOURCE_CHANGED' });
    expect(await decideLegacyReview('review', 2, 'reject', 'Superseded', 'admin')).toEqual({ ok: true });
    expect(db.healthWorkerProfile.updateMany).not.toHaveBeenCalled();
  });
  it('publishes reviewed AI changes without replacing the service record', async () => {
    db.legacyProviderServiceReview.findUnique.mockResolvedValue(aiReview);
    db.aiTechnicianService.findUnique.mockResolvedValue(aiRow);
    db.aiTechnicianProfile.findUnique.mockResolvedValue({ providerStatus: 'ACTIVE', userId: 'user' });
    db.aiTechnicianService.updateMany.mockResolvedValue({ count: 1 });
    expect(await decideLegacyReview('review', 2, 'approve', undefined, 'admin')).toEqual({ ok: true });
    expect(db.aiTechnicianService.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'ai-service', updatedAt: aiRow.updatedAt }, data: expect.objectContaining({ basePrice: '600', status: 'ACTIVE' }),
    }));
  });
  it('keeps prior pending edits when the technician immediately hides a listing', async () => {
    const hidden = { ...aiRow, isAvailable: false };
    db.aiTechnicianService.findUnique.mockResolvedValueOnce(aiRow).mockResolvedValueOnce(hidden);
    db.legacyProviderServiceReview.findUnique.mockResolvedValueOnce(aiReview).mockResolvedValueOnce(aiReview).mockResolvedValueOnce(aiReview);
    db.legacyProviderServiceReview.update.mockResolvedValue({ id: 'review' });
    await submitAiServicePatch(db as unknown as Prisma.TransactionClient, 'ai-service', { isAvailable: false });
    expect(db.aiTechnicianService.update).toHaveBeenCalledWith({ where: { id: 'ai-service' }, data: { isAvailable: false } });
    expect(db.legacyProviderServiceReview.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ payload: expect.objectContaining({ basePrice: '600', isAvailable: false }) }),
    }));
  });
  it('returns the previous publication for changed proposals and identifies unnamed providers', async () => {
    db.legacyProviderServiceReview.findMany.mockResolvedValue([{ ...aiReview, origin: 'PARTNER_SUBMISSION', note: null, submittedAt: new Date() }]);
    db.legacyProviderServiceReview.count.mockResolvedValue(1);
    db.healthWorkerProfile.findMany.mockResolvedValue([]);
    db.aiTechnicianProfile.findMany.mockResolvedValue([{ id: 'tech', displayName: null, user: { phone: '01700000000', email: null } }]);
    db.aiTechnicianService.findMany.mockResolvedValue([aiRow]);
    expect(await listLegacyReviews('PENDING', 'AI_TECHNICIAN', 50, 0)).toMatchObject({
      total: 1, rows: [{ providerName: '01700000000', current: { basePrice: '500' }, payload: { basePrice: '600' } }],
    });
  });
});
