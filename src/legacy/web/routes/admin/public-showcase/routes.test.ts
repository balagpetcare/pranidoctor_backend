import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  deny: vi.fn(),
  summary: vi.fn(),
  candidates: vi.fn(),
  publish: vi.fn(),
  categoryOptions: vi.fn(),
  prisma: { $queryRaw: vi.fn() },
}));

vi.mock('@/lib/admin-auth/api-guard', () => ({ requireAdminApiActor: mocks.auth }));
vi.mock('@/lib/admin-auth/permissions', () => ({ assertAdminCan: mocks.deny }));
vi.mock('../../../../../modules/public-showcase/public-showcase.admin.service.js', () => ({
  showcaseSummary: mocks.summary,
  showcaseCandidates: mocks.candidates,
  publishShowcaseItems: mocks.publish,
}));
vi.mock('../../../../../modules/public-showcase/public-showcase.admin.repository.js', () => ({
  categoryOptions: mocks.categoryOptions,
}));
vi.mock('../../../../../shared/database/prisma.js', () => ({ getPrisma: () => mocks.prisma }));

import { GET as getCandidates } from './candidates/route.js';
import { POST as postPublish } from './publish/route.js';
import { GET as getSummary } from './summary/route.js';

const actor = { id: 'admin-1', email: 'admin@example.test', displayName: 'Admin', role: 'ADMIN' };

const call = async (handler: (r: Request) => Promise<Response>, url: string, body?: unknown) => {
  const response = await handler(
    new Request(url, body === undefined ? { method: 'GET' } : {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
  return { status: response.status, body: await response.json(), headers: response.headers };
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ ok: true, actor });
  mocks.deny.mockReturnValue(null);
  mocks.categoryOptions.mockResolvedValue([]);
  mocks.summary.mockResolvedValue({ locale: 'bn', types: [] });
});

describe('GET /api/admin/public-showcase/summary', () => {
  it('passes the session failure straight through', async () => {
    const denied = new Response('{}', { status: 401 });
    mocks.auth.mockResolvedValue({ ok: false, response: denied });
    const result = await call(getSummary, 'http://localhost/api/admin/public-showcase/summary');
    expect(result.status).toBe(401);
  });

  it('refuses an admin without the showcase capability', async () => {
    mocks.deny.mockReturnValue(new Response('{}', { status: 403 }));
    const result = await call(getSummary, 'http://localhost/api/admin/public-showcase/summary');
    expect(result.status).toBe(403);
    expect(mocks.deny).toHaveBeenCalledWith(actor, 'showcase.view', expect.any(Request));
  });

  it('rejects an unknown edition', async () => {
    const result = await call(getSummary, 'http://localhost/api/admin/public-showcase/summary?locale=fr');
    expect(result.status).toBe(422);
    expect(mocks.summary).not.toHaveBeenCalled();
  });

  it('returns the per-type summary with category options for all four types', async () => {
    const result = await call(getSummary, 'http://localhost/api/admin/public-showcase/summary?locale=en');
    expect(result.status).toBe(200);
    expect(mocks.summary).toHaveBeenCalledWith('en');
    expect(mocks.categoryOptions).toHaveBeenCalledTimes(4);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(result.body.data).toMatchObject({
      locale: 'en',
      states: ['all', 'live', 'publishable', 'blocked', 'listed', 'unlisted'],
    });
  });

  it('reports a database failure instead of throwing', async () => {
    mocks.summary.mockRejectedValue(new Error('boom'));
    const result = await call(getSummary, 'http://localhost/api/admin/public-showcase/summary');
    expect(result.status).toBe(500);
    expect(result.body.error.code).toBe('DATABASE_ERROR');
  });
});

describe('GET /api/admin/public-showcase/candidates', () => {
  beforeEach(() => {
    mocks.candidates.mockResolvedValue({ items: [], total: 0 });
  });

  it('requires a known type', async () => {
    expect((await call(getCandidates, 'http://localhost/api/admin/public-showcase/candidates')).status).toBe(422);
    expect((await call(getCandidates, 'http://localhost/api/admin/public-showcase/candidates?type=doctor')).status).toBe(422);
    expect(mocks.candidates).not.toHaveBeenCalled();
  });

  it('caps the page size at 100', async () => {
    const result = await call(getCandidates, 'http://localhost/api/admin/public-showcase/candidates?type=product&limit=101');
    expect(result.status).toBe(422);
  });

  it('passes filters through with defaults applied', async () => {
    const result = await call(getCandidates, 'http://localhost/api/admin/public-showcase/candidates?type=station&state=blocked&page=2');
    expect(result.status).toBe(200);
    expect(mocks.candidates).toHaveBeenCalledWith('station', 'bn', {
      page: 2,
      limit: 25,
      state: 'blocked',
      q: undefined,
      category: undefined,
    });
    expect(result.body.data.meta).toEqual({
      type: 'station', locale: 'bn', page: 2, limit: 25, total: 0, hasMore: false,
    });
  });

  it('treats a blank search as no search', async () => {
    await call(getCandidates, 'http://localhost/api/admin/public-showcase/candidates?type=guide&q=%20%20');
    expect(mocks.candidates).toHaveBeenCalledWith('guide', 'bn', expect.objectContaining({ q: undefined }));
  });
});

describe('POST /api/admin/public-showcase/publish', () => {
  it('requires the publish capability', async () => {
    mocks.deny.mockReturnValue(new Response('{}', { status: 403 }));
    const result = await call(postPublish, 'http://localhost/api/admin/public-showcase/publish', {
      type: 'station', ids: ['s1'],
    });
    expect(result.status).toBe(403);
    expect(mocks.deny).toHaveBeenCalledWith(actor, 'showcase.publish', expect.any(Request));
  });

  it('rejects a body that is not JSON', async () => {
    expect((await call(postPublish, 'http://localhost/api/admin/public-showcase/publish', 'not json')).status).toBe(400);
  });

  it('rejects an empty selection and unknown fields', async () => {
    expect((await call(postPublish, 'http://localhost/api/admin/public-showcase/publish', { type: 'station', ids: [] })).status).toBe(422);
    expect((await call(postPublish, 'http://localhost/api/admin/public-showcase/publish', { type: 'station', ids: ['a'], publishAll: true })).status).toBe(422);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('surfaces the refusal with its blocking codes', async () => {
    mocks.publish.mockResolvedValue({
      ok: false,
      code: 'PUBLISH_BLOCKED',
      message: 'not renderable',
      status: 409,
      details: { blocked: [{ id: 's1', title: 'Station', blockers: [{ code: 'PROVIDER_UNVERIFIED' }] }] },
    });
    const result = await call(postPublish, 'http://localhost/api/admin/public-showcase/publish', {
      type: 'station', ids: ['s1'],
    });
    expect(result.status).toBe(409);
    expect(result.body.error.code).toBe('PUBLISH_BLOCKED');
    expect(result.body.error.details.blocked[0].blockers[0].code).toBe('PROVIDER_UNVERIFIED');
  });

  it('publishes with the signed-in actor and the default action', async () => {
    mocks.publish.mockResolvedValue({
      ok: true,
      data: { type: 'station', action: 'publish', ids: ['s1'], items: [] },
    });
    const result = await call(postPublish, 'http://localhost/api/admin/public-showcase/publish', {
      type: 'station', ids: ['s1'],
    });
    expect(result.status).toBe(200);
    expect(mocks.publish).toHaveBeenCalledWith(expect.objectContaining({
      type: 'station',
      ids: ['s1'],
      action: 'publish',
      locale: 'bn',
      actor: { id: 'admin-1', role: 'ADMIN', displayName: 'Admin' },
    }));
  });

  it('carries the unpublish action through', async () => {
    mocks.publish.mockResolvedValue({ ok: true, data: { type: 'product', action: 'unpublish', ids: [], items: [] } });
    await call(postPublish, 'http://localhost/api/admin/public-showcase/publish', {
      type: 'product', ids: ['p1'], action: 'unpublish',
    });
    expect(mocks.publish).toHaveBeenCalledWith(expect.objectContaining({ action: 'unpublish' }));
  });
});
