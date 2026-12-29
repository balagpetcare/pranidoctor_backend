import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(), doctorProfile: { findUnique: vi.fn() },
    doctorTrack: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    partnerDocument: { findMany: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    adminAuditEvent: { create: vi.fn() },
    notification: { create: vi.fn(), createMany: vi.fn() },
  };
  return { tx, $transaction: vi.fn(), doctorTrack: { findMany: vi.fn(), findUnique: vi.fn() }, doctorProfile: { update: vi.fn() } };
});
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => db }));
import { applyPetTrack, decideTrack } from './doctor-tracks.service.js';
import { submitPetReviews } from './pet-review.rules.js';

const evidence = { practiceName: 'Practice', practiceType: 'HOME_BASED', practiceAddress: 'Address',
  practiceLicenseNo: null, yearsPracticing: 3, monthlyCases: null,
  experienceSummary: 'Three years treating cats and dogs.', evidenceDocumentIds: ['experience', 'practice'] };
const now = '2026-12-17T00:00:00.000Z';

describe('pet review persistence boundary', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.$transaction.mockImplementation(async (fn) => fn(db.tx));
    db.tx.doctorProfile.findUnique.mockResolvedValue({ id: 'd', userId: 'u', providerStatus: 'ACTIVE' });
    db.tx.doctorTrack.upsert.mockResolvedValue({ id: 't' });
    db.tx.user.findUnique.mockResolvedValue({ role: 'ADMIN' });
    db.tx.user.findMany.mockResolvedValue([{ id: 'admin' }]);
    db.doctorTrack.findMany.mockResolvedValue([{ kind: 'PET', status: 'ACTIVE' }]);
    db.tx.partnerDocument.findMany.mockResolvedValue([
      { type: 'PET_EXPERIENCE_CERTIFICATE' }, { type: 'PET_PRACTICE_PROOF' },
    ]);
  });

  it('submits a new species without granting it', async () => {
    db.tx.doctorTrack.findUnique.mockResolvedValue(null);
    expect(await applyPetTrack('u', { ...evidence, practiceLicenseNo: undefined, petSpecies: ['reptile'] })).toEqual({ ok: true });
    expect(db.tx.doctorTrack.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ petSpecies: [], status: 'PENDING_VERIFICATION',
        petReviews: expect.objectContaining({ reptile: expect.objectContaining({ status: 'PENDING_VERIFICATION' }) }) }),
    }));
  });

  it('does not approve a base track before the doctor profile is active', async () => {
    db.doctorTrack.findUnique.mockResolvedValue({ id: 'base', status: 'PENDING_VERIFICATION' });
    db.tx.doctorProfile.findUnique.mockResolvedValue({ providerStatus: 'PENDING_VERIFICATION' });
    expect(await decideTrack({ doctorProfileId: 'd', kind: 'CATTLE_GOAT', action: 'approve', reviewerId: 'admin' }))
      .toMatchObject({ ok: false, httpStatus: 409 });
    expect(db.tx.doctorTrack.update).not.toHaveBeenCalled();
  });

  it('requires approved evidence before activating a species', async () => {
    const submitted = submitPetReviews({}, ['cat'], evidence, now);
    if (!submitted.ok) throw new Error(submitted.message);
    db.tx.doctorTrack.findUnique.mockResolvedValue({ id: 't', petReviews: submitted.reviews });
    db.tx.partnerDocument.findMany.mockResolvedValue([]);
    expect(await decideTrack({ doctorProfileId: 'd', kind: 'PET', species: 'cat', action: 'approve', reviewerId: 'admin' }))
      .toMatchObject({ ok: false });
    expect(db.tx.doctorTrack.update).not.toHaveBeenCalled();
  });

  it('does not approve a correction before the doctor resubmits', async () => {
    const submitted = submitPetReviews({}, ['cat'], evidence, now);
    if (!submitted.ok) throw new Error(submitted.message);
    submitted.reviews.cat!.reviewNote = 'Verify the certificate';
    db.tx.doctorTrack.findUnique.mockResolvedValue({ id: 't', petReviews: submitted.reviews });
    expect(await decideTrack({ doctorProfileId: 'd', kind: 'PET', species: 'cat', action: 'approve', reviewerId: 'admin' }))
      .toMatchObject({ ok: false, httpStatus: 409 });
    expect(db.tx.doctorTrack.update).not.toHaveBeenCalled();
  });

  it('requires an administrator to verify shared evidence for the selected species', async () => {
    const submitted = submitPetReviews({}, ['cat', 'dog'], evidence, now);
    if (!submitted.ok) throw new Error(submitted.message);
    db.tx.doctorTrack.findUnique.mockResolvedValue({ id: 't', petReviews: submitted.reviews });
    expect(await decideTrack({ doctorProfileId: 'd', kind: 'PET', species: 'cat', action: 'approve', reviewerId: 'admin' }))
      .toMatchObject({ ok: false, httpStatus: 422 });
    expect(await decideTrack({ doctorProfileId: 'd', kind: 'PET', species: 'cat', action: 'approve', reviewerId: 'admin', evidenceReviewed: true }))
      .toEqual({ ok: true });
    expect(db.tx.doctorTrack.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ petReviews: expect.objectContaining({ cat: expect.objectContaining({
        history: [expect.objectContaining({ action: 'approve', evidenceReviewed: true })],
      }) }) }),
    }));
  });

  it('rejects submissions without linked evidence', async () => {
    db.tx.partnerDocument.findMany.mockResolvedValue([]);
    expect(await applyPetTrack('u', { ...evidence, practiceLicenseNo: undefined, petSpecies: ['cat'] }))
      .toMatchObject({ ok: false, httpStatus: 422 });
    expect(db.tx.doctorTrack.upsert).not.toHaveBeenCalled();
  });

  it('rejects documents already linked to another species', async () => {
    const submitted = submitPetReviews({}, ['cat'], evidence, now);
    if (!submitted.ok) throw new Error(submitted.message);
    db.tx.doctorTrack.findUnique.mockResolvedValue({ petReviews: submitted.reviews });
    db.tx.partnerDocument.findMany.mockResolvedValue([
      { id: 'experience', type: 'PET_EXPERIENCE_CERTIFICATE' },
      { id: 'practice', type: 'PET_PRACTICE_PROOF' },
    ]);
    expect(await applyPetTrack('u', { ...evidence, practiceLicenseNo: undefined, petSpecies: ['dog'] }))
      .toMatchObject({ ok: false, httpStatus: 409 });
    expect(db.tx.doctorTrack.upsert).not.toHaveBeenCalled();
  });

  it('allows explicitly confirmed, owned documents to be linked to another species', async () => {
    const submitted = submitPetReviews({}, ['cat'], evidence, now);
    if (!submitted.ok) throw new Error(submitted.message);
    db.tx.doctorTrack.findUnique.mockResolvedValue({ petReviews: submitted.reviews });
    db.tx.partnerDocument.findMany.mockResolvedValue([
      { id: 'experience', type: 'PET_EXPERIENCE_CERTIFICATE' },
      { id: 'practice', type: 'PET_PRACTICE_PROOF' },
    ]);
    expect(await applyPetTrack('u', { ...evidence, practiceLicenseNo: undefined, petSpecies: ['dog'],
      confirmedReusableDocumentIds: ['experience', 'practice'] })).toEqual({ ok: true });
    expect(db.tx.doctorTrack.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ petReviews: expect.objectContaining({
        dog: expect.objectContaining({ status: 'PENDING_VERIFICATION', confirmedReusableDocumentIds: ['experience', 'practice'] }),
      }) }),
    }));
    expect(db.tx.partnerDocument.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'u', role: 'DOCTOR' }),
    }));
  });

  it('rejects confirmation for a document not attached to the application', async () => {
    db.tx.doctorTrack.findUnique.mockResolvedValue(null);
    expect(await applyPetTrack('u', { ...evidence, practiceLicenseNo: undefined, petSpecies: ['dog'],
      confirmedReusableDocumentIds: ['unrelated'] })).toMatchObject({ ok: false, httpStatus: 422 });
    expect(db.tx.doctorTrack.upsert).not.toHaveBeenCalled();
  });

  it('requires separate submissions for separate species', async () => {
    expect(await applyPetTrack('u', { ...evidence, practiceLicenseNo: undefined, petSpecies: ['cat', 'dog'] }))
      .toMatchObject({ ok: false, httpStatus: 422 });
  });

  it('persists only the individually approved species and reviewer', async () => {
    const submitted = submitPetReviews({}, ['cat', 'dog'], evidence, now);
    if (!submitted.ok) throw new Error(submitted.message);
    db.tx.doctorTrack.findUnique.mockResolvedValue({ id: 't', petReviews: submitted.reviews });
    expect(await decideTrack({ doctorProfileId: 'd', kind: 'PET', species: 'cat', action: 'approve', reviewerId: 'admin', evidenceReviewed: true }))
      .toEqual({ ok: true });
    expect(db.tx.doctorTrack.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ petSpecies: ['cat'], petReviews: expect.objectContaining({
        cat: expect.objectContaining({ status: 'ACTIVE', history: [expect.objectContaining({ reviewerId: 'admin' })] }),
        dog: expect.objectContaining({ status: 'PENDING_VERIFICATION' }),
      }) }),
    }));
  });
});
