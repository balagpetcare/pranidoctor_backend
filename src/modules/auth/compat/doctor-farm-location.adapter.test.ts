import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  area: { findFirst: vi.fn(), findMany: vi.fn() },
  discover: vi.fn(),
}));
vi.mock('../../../legacy/web/lib/mobile-auth/guard.js', () => ({ requireMobileCustomer: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: () => ({ area: mocks.area }) }));
vi.mock('../../service-flow/doctor-discovery.service.js', () => ({ discoverDoctorServices: mocks.discover }));
import { handleFarmAreaPreview, handleFarmDiscoveryLocations } from './doctor-farm-location.adapter.js';

describe('farm discovery locations', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ ok: true });
    mocks.area.findFirst.mockResolvedValue({ id: 'parent' });
    mocks.area.findMany.mockResolvedValue([{ id: 'u1', name: 'Union', nameBn: 'ইউনিয়ন' }]);
    mocks.discover.mockResolvedValue({ items: [], locationRequired: false });
  });

  it('requires a signed-in customer', async () => {
    const response = new Response(null, { status: 401 });
    mocks.auth.mockResolvedValue({ ok: false, response });
    expect(await handleFarmDiscoveryLocations(new Request('http://local/?level=DISTRICT'))).toBe(response);
    expect(await handleFarmAreaPreview(new Request('http://local/', { method: 'POST' }))).toBe(response);
    expect(mocks.area.findMany).not.toHaveBeenCalled();
  });

  it('lists only children of an active parent at the expected level', async () => {
    const response = await handleFarmDiscoveryLocations(new Request('http://local/?level=UNION&parentId=up1'));
    expect(response.status).toBe(200);
    expect(mocks.area.findFirst).toHaveBeenCalledWith({
      where: { id: 'up1', isActive: true, type: 'UPAZILA' }, select: { id: true },
    });
    expect(mocks.area.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { type: 'UNION', isActive: true, parentId: 'up1' },
    }));
    mocks.area.findFirst.mockResolvedValue(null);
    expect((await handleFarmDiscoveryLocations(new Request('http://local/?level=UPAZILA&parentId=bad'))).status).toBe(422);
    expect((await handleFarmDiscoveryLocations(new Request('http://local/?level=UNION'))).status).toBe(422);
  });

  it('previews only farm species for an active union', async () => {
    const post = (body: unknown) => new Request('http://local/', { method: 'POST', body: JSON.stringify(body) });
    const response = await handleFarmAreaPreview(post({ species: 'cow', areaId: 'u1' }));
    expect(await response.json()).toMatchObject({ data: { locationPrecision: 'AREA', items: [] } });
    expect(mocks.discover).toHaveBeenCalledWith('cow', 'HOME_VISIT', 'u1', undefined, undefined, undefined, true);
    expect((await handleFarmAreaPreview(post({ species: 'cat', areaId: 'u1' }))).status).toBe(422);
    mocks.area.findFirst.mockResolvedValue(null);
    expect((await handleFarmAreaPreview(post({ species: 'cow', areaId: 'bad' }))).status).toBe(422);
  });
});
