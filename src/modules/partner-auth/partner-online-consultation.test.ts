import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  doctorProfile: { findUnique: vi.fn() },
  aiTechnicianProfile: { findUnique: vi.fn() },
  healthWorkerProfile: { findUnique: vi.fn() },
  doctorTrack: { findMany: vi.fn() },
  providerPresence: { findUnique: vi.fn() },
  serviceCatalogItem: { findUnique: vi.fn(), findMany: vi.fn() },
  providerServiceOffering: {
    findFirst: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  providerServiceImage: { findMany: vi.fn() },
  providerServiceVideo: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));

import { addCatalogOffering, getServiceSetup } from './partner-services.service.js';

const doctorCtx = () => {
  db.doctorProfile.findUnique.mockResolvedValue({
    id: 'd1', providerStatus: 'ACTIVE',
    onlineFeeBdt: null, emergencyFeeBdt: null, visitFeeBdt: null,
    acceptsOnlineConsultation: true, acceptsEmergency: true,
  });
  db.aiTechnicianProfile.findUnique.mockResolvedValue(null);
  db.healthWorkerProfile.findUnique.mockResolvedValue(null);
  db.doctorTrack.findMany.mockResolvedValue([{ kind: 'PET', status: 'ACTIVE', petSpecies: ['cat'] }]);
};

const mockOffering = () => ({
  id: 's1', mode: 'ONLINE_CONSULTATION', species: ['cat'], bookingModes: ['SCHEDULED'],
  priceBdt: { toString: () => '300' }, durationMinutes: null, isActive: true, adminHidden: false,
  catalogId: 'c1', approval: 'APPROVED', approvalNote: null, includes: [],
  pendingEdit: null, pendingEditNote: null,
  ratingAvg: { toString: () => '4.5' }, ratingCount: 3, title: 'পরামর্শ',
  description: null, sortOrder: 0, createdAt: new Date(),
});

describe('addCatalogOffering species rules', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    doctorCtx();
    db.serviceCatalogItem.findUnique.mockResolvedValue({
      id: 'c1', titleBn: 'অনলাইন পরামর্শ', titleEn: 'Online consultation',
      description: null, category: 'CONSULTATION', mode: 'ONLINE_CONSULTATION',
      species: ['pet'], providerKinds: ['DOCTOR'], minPriceBdt: null, maxPriceBdt: null,
      suggestedDurationMinutes: 20, includes: [], isActive: true,
    });
    db.providerServiceOffering.findFirst.mockResolvedValue(null);
    db.providerServiceOffering.count.mockResolvedValue(0);
  });

  it('rejects a group code as the fine-grained species for a doctor offering', async () => {
    const result = await addCatalogOffering('u1', {
      catalogId: 'c1', priceBdt: 300, isActive: false, species: 'pet',
    });
    expect(result).toMatchObject({ ok: false, code: 'SPECIES_GROUP_NOT_ALLOWED' });
    expect(db.providerServiceOffering.create).not.toHaveBeenCalled();
  });

  it('accepts a fine-grained species for a doctor offering', async () => {
    db.providerServiceOffering.create.mockResolvedValue({ id: 'new-offering' });
    db.user.findMany.mockResolvedValue([]);
    db.$transaction.mockImplementation(async (fn) => fn(db));
    const result = await addCatalogOffering('u1', {
      catalogId: 'c1', priceBdt: 300, isActive: false, species: 'cat',
    });
    expect(result).toEqual({ ok: true, data: null });
    expect(db.providerServiceOffering.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ species: ['cat'] }),
      }),
    );
  });
});

describe('getServiceSetup online consultation view', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    doctorCtx();
    db.providerServiceOffering.findMany.mockResolvedValue([mockOffering()]);
    db.serviceCatalogItem.findMany.mockResolvedValue([]);
    db.providerServiceImage.findMany.mockResolvedValue([]);
    db.providerServiceVideo.findMany.mockResolvedValue([]);
    db.user.findMany.mockResolvedValue([]);
  });

  it('exposes instantPermission and offering bookingModes to the partner app', async () => {
    db.providerPresence.findUnique.mockResolvedValue({ instantPermission: true });
    const result = await getServiceSetup('u1');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.instantPermission).toBe(true);
    expect(result.data.offerings[0].bookingModes).toEqual(['SCHEDULED']);
    expect(result.data.allowedSpecies).toContain('cat');
    expect(result.data.offerings[0].needsSpeciesSplit).toBe(false);
    expect(result.data.offerings[0].suggestedSpecies).toEqual([]);
  });

  it('flags legacy group-code offerings and proposes fine-grained species', async () => {
    db.providerPresence.findUnique.mockResolvedValue({ instantPermission: false });
    db.providerServiceOffering.findMany.mockResolvedValue([
      { ...mockOffering(), id: 'g1', species: ['pet'], bookingModes: [], title: 'পোষা প্রাণীর সেবা' },
    ]);
    const result = await getServiceSetup('u1');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const offering = result.data.offerings[0];
    expect(offering.needsSpeciesSplit).toBe(true);
    // Doctor approved for cat only (doctorCtx) => proposal is just cat.
    expect(offering.suggestedSpecies).toEqual(['cat']);
  });

  it('defaults instantPermission to false when no presence row exists', async () => {
    db.providerPresence.findUnique.mockResolvedValue(null);
    const result = await getServiceSetup('u1');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.instantPermission).toBe(false);
  });
});
