import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), db: vi.fn() }));
vi.mock('../../../legacy/web/lib/admin-auth/api-guard.js', () => ({ requireAdminApiActor: mocks.auth }));
vi.mock('../../../shared/database/prisma.js', () => ({ getPrisma: mocks.db }));
import { createTelemedOverviewRouter } from './overview.routes.js';

let server: Server | undefined;
afterEach(() => { server?.close(); vi.resetAllMocks(); });
async function request() {
  const app = express();
  app.use(createTelemedOverviewRouter());
  server = app.listen(0);
  await new Promise<void>((resolve) => server!.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing port');
  return fetch(`http://127.0.0.1:${address.port}/admin/overview`);
}
describe('telemedicine overview', () => {
  it('denies unauthenticated requests without querying data', async () => {
    mocks.auth.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await request()).status).toBe(401);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it('denies non-admin staff', async () => {
    mocks.auth.mockResolvedValue({ ok: true, actor: { role: 'SUPPORT' } });
    expect((await request()).status).toBe(403);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it('returns only status counts to an admin', async () => {
    mocks.auth.mockResolvedValue({ ok: true, actor: { role: 'ADMIN' } });
    const groupBy = vi.fn().mockResolvedValue([{ status: 'COMPLETED', _count: { _all: 3 } }]);
    mocks.db.mockReturnValue({ telemedConsultation: { groupBy }, telemedVideoCall: { groupBy }, telemedPayment: { groupBy }, telemedDoctorEarning: { groupBy } });
    const response = await request();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ consultations: { COMPLETED: 3 }, calls: { COMPLETED: 3 }, payments: { COMPLETED: 3 }, earnings: { COMPLETED: 3 } });
  });
});
