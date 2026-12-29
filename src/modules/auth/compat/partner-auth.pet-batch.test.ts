import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ guard: vi.fn(), apply: vi.fn() }));
vi.mock('../../partner-auth/partner-guard.js', () => ({ requirePartnerUser: mocks.guard }));
vi.mock('../../partner-auth/doctor-tracks.service.js', () => ({
  applyPetTrack: mocks.apply, tracksOfDoctor: vi.fn(),
}));
import { handlePetTrackApply } from './partner-auth.adapter.js';

const application = (species: string) => ({
  practiceName: 'City Clinic', practiceType: 'CLINIC', practiceAddress: 'Dhaka central',
  petSpecies: [species], yearsPracticing: 3,
  experienceSummary: 'Relevant species treatment experience.',
  evidenceDocumentIds: ['experience', 'practice'],
  confirmedReusableDocumentIds: ['experience', 'practice'],
});
const request = (body: unknown) => new Request('http://localhost/api/mobile/partner/doctor/pet-track', {
  method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
});

describe('pet application batch endpoint', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.guard.mockResolvedValue({ ok: true, userId: 'doctor-user' });
  });

  it('reports independent outcomes and passes the authenticated owner', async () => {
    mocks.apply.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, httpStatus: 409, message: 'Already submitted' });
    const response = await handlePetTrackApply(request({ applications: [application('cat'), application('dog')] }));
    expect(await response.json()).toMatchObject({ ok: true, data: { results: [
      { species: 'cat', ok: true }, { species: 'dog', ok: false, message: 'Already submitted' },
    ] } });
    expect(mocks.apply).toHaveBeenCalledTimes(2);
    expect(mocks.apply).toHaveBeenCalledWith('doctor-user', expect.objectContaining({ petSpecies: ['cat'] }));
  });

  it('rejects duplicate species before writing any application', async () => {
    const response = await handlePetTrackApply(request({ applications: [application('cat'), application('cat')] }));
    expect(response.status).toBe(422);
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it('does not write without an authenticated partner', async () => {
    mocks.guard.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await handlePetTrackApply(request({ applications: [application('cat')] }))).status).toBe(401);
    expect(mocks.apply).not.toHaveBeenCalled();
  });
});
