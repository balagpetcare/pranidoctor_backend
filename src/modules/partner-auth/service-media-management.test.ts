import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  db: {
    doctorProfile: { findUnique: vi.fn() },
    aiTechnicianProfile: { findUnique: vi.fn() },
    healthWorkerProfile: { findUnique: vi.fn() },
    doctorTrack: { findMany: vi.fn() },
    providerServiceOffering: { findFirst: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    providerServiceImage: { findFirst: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn(), create: vi.fn() },
    uploadedFile: { update: vi.fn() },
    $transaction: vi.fn(),
  },
  upload: vi.fn(),
  notify: vi.fn(),
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.db }));
vi.mock('../../legacy/web/lib/storage/storage-module.js', () => ({ uploadFile: mocks.upload }));
vi.mock('./doctor-review-notifications.js', () => ({
  notifyProviderServiceSubmission: mocks.notify, notifyDoctorSubmission: vi.fn(),
  recordProviderServiceDecision: vi.fn(),
}));
import { deleteOffering } from './partner-services.service.js';
import { replaceOfferingImage } from './service-gallery.service.js';

describe('service media ownership and removal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.db.doctorProfile.findUnique.mockResolvedValue({ id: 'd1', providerStatus: 'ACTIVE' });
    mocks.db.aiTechnicianProfile.findUnique.mockResolvedValue(null);
    mocks.db.healthWorkerProfile.findUnique.mockResolvedValue(null);
    mocks.db.doctorTrack.findMany.mockResolvedValue([{ kind: 'CATTLE_GOAT', status: 'ACTIVE', petSpecies: [] }]);
  });

  it('keeps service history when removing a booked service', async () => {
    mocks.db.providerServiceOffering.findFirst.mockResolvedValue({ _count: { serviceRequests: 1, reviews: 0 } });
    await expect(deleteOffering('u1', 's1')).resolves.toEqual({ ok: true, data: null });
    expect(mocks.db.providerServiceOffering.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', kind: 'DOCTOR', providerId: 'd1' }, data: { isActive: false },
    });
    expect(mocks.db.providerServiceOffering.deleteMany).not.toHaveBeenCalled();
  });

  it('replaces an owned image as pending and preserves its cover position', async () => {
    mocks.db.providerServiceOffering.findFirst.mockResolvedValue({ id: 's1' });
    mocks.db.providerServiceImage.findFirst.mockResolvedValue({
      id: 'i1', uploadedFileId: 'old-file', sortOrder: 2, isCover: true,
    });
    mocks.upload.mockResolvedValue({ ok: true, data: { fileId: 'new-file' } });
    mocks.db.providerServiceImage.deleteMany.mockResolvedValue({ count: 1 });
    mocks.db.providerServiceImage.findMany.mockResolvedValue([]);
    mocks.db.$transaction.mockImplementation(async (fn: (tx: typeof mocks.db) => Promise<unknown>) => fn(mocks.db));
    await expect(replaceOfferingImage({
      userId: 'u1', offeringId: 's1', imageId: 'i1',
      file: { buffer: Buffer.from('image'), name: 'photo.png', mime: 'image/png' },
      appBaseUrl: 'https://example.com',
    })).resolves.toEqual({ ok: true, data: [] });
    expect(mocks.db.providerServiceImage.create).toHaveBeenCalledWith({ data: {
      offeringId: 's1', uploadedFileId: 'new-file', sortOrder: 2, isCover: true, approval: 'PENDING',
    } });
    expect(mocks.db.uploadedFile.update).toHaveBeenCalledWith({
      where: { id: 'old-file' }, data: { status: 'DELETED' },
    });
  });

  it('does not upload a replacement for another provider service', async () => {
    mocks.db.providerServiceOffering.findFirst.mockResolvedValue(null);
    const result = await replaceOfferingImage({
      userId: 'u1', offeringId: 's2', imageId: 'i1',
      file: { buffer: Buffer.from('image'), name: 'photo.png', mime: 'image/png' },
      appBaseUrl: 'https://example.com',
    });
    expect(result).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('does not upload when the image belongs to a different service', async () => {
    mocks.db.providerServiceOffering.findFirst.mockResolvedValue({ id: 's1' });
    mocks.db.providerServiceImage.findFirst.mockResolvedValue(null);
    const result = await replaceOfferingImage({
      userId: 'u1', offeringId: 's1', imageId: 'i2',
      file: { buffer: Buffer.from('image'), name: 'photo.png', mime: 'image/png' },
      appBaseUrl: 'https://example.com',
    });
    expect(result).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(mocks.db.providerServiceImage.findFirst).toHaveBeenCalledWith({ where: { id: 'i2', offeringId: 's1' } });
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
