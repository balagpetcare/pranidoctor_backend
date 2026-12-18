import { randomInt, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Never fall back to the application's database. This suite writes synthetic accounts.
const url = process.env.TEST_DATABASE_URL?.trim();
const target = url ? new URL(url) : null;
if (target && (!['127.0.0.1', 'localhost'].includes(target.hostname) ||
  !target.pathname.endsWith('_test') || process.env.DATABASE_URL !== url)) {
  throw new Error('Auth integration requires an explicit matching local *_test database.');
}

describe.skipIf(!target)('mobile authentication on PostgreSQL', () => {
  let db: ReturnType<typeof import('../../shared/database/prisma.js')['getPrisma']>;
  let register: typeof import('../../legacy/web/routes/mobile/auth/register/route.js')['POST'];
  let login: typeof import('../../legacy/web/routes/mobile/auth/login/route.js')['POST'];
  let refresh: typeof import('../../legacy/web/routes/mobile/auth/refresh/route.js')['POST'];
  let logout: typeof import('../../legacy/web/routes/mobile/auth/logout/route.js')['POST'];
  let me: typeof import('../../legacy/web/routes/mobile/me/route.js');
  const password = 'IntegrationPass8';
  const email = () => `auth-${randomUUID()}@example.test`;
  const phone = () => `017${String(randomInt(100000000)).padStart(8, '0')}`;
  const call = (handler: (r: Request) => Promise<Response>, body: unknown, token?: string, method = 'POST') =>
    handler(new Request('http://localhost/api/mobile/test', {
      method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    }));
  const data = async (response: Response) => (await response.json() as { data: Record<string, any> }).data;
  beforeAll(async () => {
    const { loadConfig } = await import('../../shared/config/config.loader.js');
    const { createLogger } = await import('../../shared/logger/logger.js');
    const { createPrismaClient } = await import('../../shared/database/prisma.js');
    const config = loadConfig();
    createLogger(config);
    db = createPrismaClient({ config: { ...config, database: { ...config.database, url: url! } } });
    register = (await import('../../legacy/web/routes/mobile/auth/register/route.js')).POST;
    login = (await import('../../legacy/web/routes/mobile/auth/login/route.js')).POST;
    refresh = (await import('../../legacy/web/routes/mobile/auth/refresh/route.js')).POST;
    logout = (await import('../../legacy/web/routes/mobile/auth/logout/route.js')).POST;
    me = await import('../../legacy/web/routes/mobile/me/route.js');
  }, 30000);
  afterAll(async () => { if (target) await (await import('../../shared/database/prisma.js')).disconnectPrisma(); });

  it.each(['email', 'mobile', 'both'] as const)('persists %s registration and issues credentials', async (kind) => {
    const e = email(), p = phone();
    const response = await call(register, { name: 'Test customer', password,
      ...(kind !== 'mobile' ? { email: e } : {}), ...(kind !== 'email' ? { mobile: p } : {}) });
    expect(response.status).toBe(200);
    const result = await data(response);
    expect(result.accessToken).toBeTruthy();
    expect(result.refreshToken).toBeTruthy();
    const row = await db.user.findUniqueOrThrow({ where: { id: result.user.id }, include: { customerProfile: true } });
    expect(row.email).toBe(kind === 'mobile' ? null : e);
    expect(row.phone).toBe(kind === 'email' ? null : `88${p}`);
    expect(row.role).toBe('CUSTOMER');
    expect(row.customerProfile?.displayName).toBe('Test customer');
    expect(await bcrypt.compare(password, row.passwordHash)).toBe(true);
    expect(row.passwordHash).not.toBe(password);
    for (const identifier of kind === 'both' ? [e, p] : [kind === 'email' ? e : p]) {
      expect((await call(login, { identifier, password })).status).toBe(200);
    }
    expect((await call(login, { identifier: kind === 'email' ? e : p, password: 'wrong' })).status).toBe(401);
  });

  it('rejects missing, invalid, weak and duplicate identifiers', async () => {
    const e = email(), p = phone();
    for (const body of [{}, { email: 'invalid' }, { mobile: '012invalid' }, { email: e, password: '1234567' }]) {
      expect((await call(register, { name: 'Test', password, ...body })).status).toBe(422);
    }
    expect((await call(register, { name: 'Test', email: e, mobile: p, password })).status).toBe(200);
    expect((await call(register, { name: 'Test', email: e, password })).status).toBe(409);
    expect((await call(register, { name: 'Test', mobile: p, password })).status).toBe(409);
  });

  it('allows only one concurrent registration for an identifier', async () => {
    const body = { name: 'Test', email: email(), password };
    const responses = await Promise.all([call(register, body), call(register, body)]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
  });

  it('preserves partner registration with a pending provider profile', async () => {
    const { registerPartner } = await import('../partner-auth/partner-register.service.js');
    const result = await registerPartner({ name: 'Test partner', email: email(), mobile: phone(),
      password, primaryRole: 'AI_TECHNICIAN' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.profileCreated).toBe(true);
    const user = await db.user.findUniqueOrThrow({ where: { id: result.userId },
      include: { aiTechnicianProfile: true } });
    expect(user.role).toBe('CUSTOMER');
    expect(user.aiTechnicianProfile?.providerStatus).toBe('PENDING_VERIFICATION');
  });

  it('preserves legacy synthetic email login and rejects inactive users', async () => {
    const e = `${randomUUID()}@mobile-otp.pranidoctor.internal`, p = phone();
    const user = await db.user.create({ data: { email: e, phone: `88${p}`, role: 'CUSTOMER',
      passwordHash: await bcrypt.hash(password, 10), customerProfile: { create: { displayName: 'Test' } } } });
    expect((await call(login, { identifier: e, password })).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(e);
    const { SignJWT } = await import('jose');
    const { getMobileJwtSecret, MOBILE_AUDIENCE, MOBILE_ISSUER } = await import('./tokens/mobile-jwt.js');
    const staleToken = await new SignJWT({ role: 'CUSTOMER', type: 'access', ctx: 'mobile' })
      .setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setAudience(MOBILE_AUDIENCE)
      .setIssuer(MOBILE_ISSUER).setIssuedAt(Math.floor(Date.now() / 1000) - 60)
      .setExpirationTime('1h').sign(new TextEncoder().encode(getMobileJwtSecret()!));
    expect((await call(me.GET, {}, staleToken, 'GET')).status).toBe(401);
    await db.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
    expect((await call(login, { identifier: p, password })).status).toBe(401);
  });

  it('rotates once, revokes on credential change and enforces profile authorization', async () => {
    const response = await call(register, { name: 'Test', email: email(), mobile: phone(), password });
    const credentials = await data(response);
    expect((await call(me.GET, {}, undefined, 'GET')).status).toBe(401);
    expect((await call(me.GET, {}, credentials.accessToken, 'GET')).status).toBe(200);
    const rotations = await Promise.all([
      call(refresh, { refreshToken: credentials.refreshToken }),
      call(refresh, { refreshToken: credentials.refreshToken }),
    ]);
    expect(rotations.map(r => r.status).sort()).toEqual([200, 401]);
    const rotated = await data(rotations.find(r => r.status === 200)!);
    const nextPhone = phone();
    expect((await call(me.PATCH, { mobile: nextPhone, currentPassword: 'wrong' }, rotated.accessToken, 'PATCH')).status).toBe(401);
    const changed = await call(me.PATCH, { mobile: nextPhone, currentPassword: password }, rotated.accessToken, 'PATCH');
    expect(changed.status).toBe(200);
    expect((await data(changed)).reauthenticationRequired).toBe(true);
    expect((await call(me.GET, {}, rotated.accessToken, 'GET')).status).toBe(401);
    expect((await call(refresh, { refreshToken: rotated.refreshToken })).status).toBe(401);
    const signedIn = await data(await call(login, { identifier: nextPhone, password }));
    expect((await call(logout, {}, signedIn.accessToken)).status).toBe(200);
    expect((await call(me.GET, {}, signedIn.accessToken, 'GET')).status).toBe(401);
  }, 30000);
});
