import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../../generated/prisma/index.js';
import { notifyDoctorDecision, notifyDoctorSubmission, recordDoctorReview, notifyProviderServiceSubmission, recordProviderServiceDecision } from './doctor-review-notifications.js';

function transaction() {
  const tx = {
    user: { findMany: vi.fn(), findUnique: vi.fn() },
    notification: { create: vi.fn(), createMany: vi.fn() },
    adminAuditEvent: { create: vi.fn() },
    providerServiceOffering: { findUnique: vi.fn() },
    doctorProfile: { findUnique: vi.fn() },
    aiTechnicianProfile: { findUnique: vi.fn() },
    healthWorkerProfile: { findUnique: vi.fn() },
  };
  return { tx, db: tx as unknown as Prisma.TransactionClient };
}

describe('doctor review records', () => {
  it('notifies active administrators without including identity documents', async () => {
    const { tx, db } = transaction();
    tx.user.findMany.mockResolvedValue([{ id: 'admin' }]);
    await notifyDoctorSubmission(db, 'document', 'doc');
    expect(tx.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'ACTIVE' } }));
    expect(tx.notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ userId: 'admin', metadataJson: { doctorReview: true, subject: 'document', id: 'doc' } })] });
  });
  it('sends feedback to the doctor and records the reviewer', async () => {
    const { tx, db } = transaction();
    tx.user.findUnique.mockResolvedValue({ role: 'ADMIN' });
    await notifyDoctorDecision(db, 'doctor', 'service', 'reject', 'Please clarify the service');
    await recordDoctorReview(db, 'admin', 'service', 'service', 'reject');
    expect(tx.notification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'doctor', body: 'Please clarify the service' }) });
    expect(tx.adminAuditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: 'admin', targetId: 'service', afterJson: { action: 'reject' } }) });
  });
  it('rejects audit records for a non administrator', async () => {
    const { tx, db } = transaction();
    tx.user.findUnique.mockResolvedValue({ role: 'CUSTOMER' });
    await expect(recordDoctorReview(db, 'customer', 'document', 'doc', 'approve')).rejects.toThrow();
    expect(tx.adminAuditEvent.create).not.toHaveBeenCalled();
  });
});

describe('shared provider service review', () => {
  it('notifies active admins with a service reference', async () => {
    const { tx, db } = transaction();
    tx.user.findMany.mockResolvedValue([{ id: 'admin' }]);
    await notifyProviderServiceSubmission(db, 'AI_TECHNICIAN', 'service');
    expect(tx.notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
      userId: 'admin', metadataJson: { providerServiceReview: true, kind: 'AI_TECHNICIAN', offeringId: 'service', subject: 'service' },
    })] });
  });
  it('marks published service updates as informational', async () => {
    const { tx, db } = transaction();
    tx.user.findMany.mockResolvedValue([{ id: 'admin' }]);
    await notifyProviderServiceSubmission(db, 'HEALTH_WORKER', 'service', 'update');
    expect(tx.notification.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
      metadataJson: { providerServiceReview: true, kind: 'HEALTH_WORKER', offeringId: 'service', subject: 'update' },
    })] });
  });
  it.each(['AI_TECHNICIAN', 'HEALTH_WORKER'] as const)('records and notifies a %s decision', async kind => {
    const { tx, db } = transaction();
    tx.providerServiceOffering.findUnique.mockResolvedValue({ kind, providerId: 'profile' });
    const profile = kind === 'AI_TECHNICIAN' ? tx.aiTechnicianProfile : tx.healthWorkerProfile;
    profile.findUnique.mockResolvedValue({ userId: 'partner' });
    tx.user.findUnique.mockResolvedValue({ role: 'ADMIN' });
    await recordProviderServiceDecision(db, 'service', 'service', 'reject', 'admin', 'Please clarify');
    expect(tx.adminAuditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: 'admin', targetId: 'service' }) });
    expect(tx.notification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'partner', body: 'Please clarify' }) });
  });
  it('rejects a non-admin reviewer', async () => {
    const { tx, db } = transaction();
    tx.providerServiceOffering.findUnique.mockResolvedValue({ kind: 'HEALTH_WORKER', providerId: 'profile' });
    tx.healthWorkerProfile.findUnique.mockResolvedValue({ userId: 'partner' });
    tx.user.findUnique.mockResolvedValue({ role: 'CUSTOMER' });
    await expect(recordProviderServiceDecision(db, 'service', 'service', 'approve', 'customer')).rejects.toThrow();
    expect(tx.notification.create).not.toHaveBeenCalled();
  });
});
