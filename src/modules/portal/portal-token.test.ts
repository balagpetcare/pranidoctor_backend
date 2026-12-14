import { beforeAll, describe, expect, it } from 'vitest';

import { signPortalToken, verifyPortalToken, isStepUpFresh, readPortalTokenFromCookieHeader } from './portal-token.js';

beforeAll(() => {
  process.env.PORTAL_JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
});

describe('portal token', () => {
  it('round-trips and keeps stage and stepUpAt', async () => {
    const t = await signPortalToken({ sub: 'u1', email: 'a@b.c', stage: 'active', stepUpAt: 1000, sid: 's' });
    const v = await verifyPortalToken(t);
    expect(v).toMatchObject({ sub: 'u1', stage: 'active', stepUpAt: 1000, sid: 's' });
  });
  it('rejects a token signed with another secret', async () => {
    const t = await signPortalToken({ sub: 'u1', email: 'a@b.c', stage: 'active', sid: 's' });
    process.env.PORTAL_JWT_SECRET = 'another-secret-another-secret-9999';
    expect(await verifyPortalToken(t)).toBeNull();
    process.env.PORTAL_JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
  });
  it('an admin-style token (no portal audience) is rejected', async () => {
    const { SignJWT } = await import('jose');
    const t = await new SignJWT({ role: 'ADMIN', email: 'a@b.c', stage: 'active' })
      .setProtectedHeader({ alg: 'HS256' }).setSubject('u').setExpirationTime('1h')
      .sign(new TextEncoder().encode(process.env.PORTAL_JWT_SECRET));
    expect(await verifyPortalToken(t)).toBeNull();
  });
  it('step-up freshness window', () => {
    const now = 2_000_000_000_000;
    expect(isStepUpFresh(now / 1000 - 60, now)).toBe(true);
    expect(isStepUpFresh(now / 1000 - 3600, now)).toBe(false);
    expect(isStepUpFresh(undefined, now)).toBe(false);
  });
  it('reads the cookie', () => {
    expect(readPortalTokenFromCookieHeader('a=1; prani_portal_token=abc; b=2')).toBe('abc');
    expect(readPortalTokenFromCookieHeader('prani_admin_token=zzz')).toBeNull();
  });
});
