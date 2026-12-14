import { beforeAll, describe, expect, it } from 'vitest';

import { pickLiveMembership } from './portal-membership.js';
import { lookupPortalSession } from './portal-session-lookup.js';
import {
  checkPortalSession,
  createPortalSession,
  hashSid,
  revokePortalSession,
  revokePortalSessionsForOrganization,
  revokePortalSessionsForUser,
  type SessionDb,
} from './portal-session.service.js';
import { getPortalJwtSecret, signPortalToken } from './portal-token.js';

type Row = {
  id: string; userId: string; channel: string; status: string; expiresAt: Date; lastSeenAt: Date;
  organizationId: string | null; sidHash: string | null; revokedAt?: Date; revokedReason?: string;
};

/** In-memory stand-in for the slice of Prisma the session module uses. */
function fakeDb(members: Array<{ organizationId: string; userId: string }> = []) {
  const rows: Row[] = [];
  let n = 0;
  const match = (r: Row, w: Record<string, any>): boolean =>
    Object.entries(w).every(([k, v]) => {
      if (k === 'OR') return (v as Array<Record<string, any>>).some((x) => match(r, x));
      const val = (r as any)[k];
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('in' in v) return (v.in as unknown[]).includes(val);
        if ('not' in v) return val !== v.not;
      }
      return val === v;
    });
  const db: SessionDb = {
    userSession: {
      async create({ data }) {
        const row = { id: `s${++n}`, lastSeenAt: new Date(), ...data } as unknown as Row;
        rows.push(row);
        return { id: row.id };
      },
      async findUnique({ where }) {
        return rows.find((r) => r.sidHash === where.sidHash) ?? null;
      },
      async update({ where, data }) {
        Object.assign(rows.find((r) => r.id === where.id) as Row, data);
        return null;
      },
      async updateMany({ where, data }) {
        const hit = rows.filter((r) => match(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
    organizationMember: {
      async findMany({ where }) {
        return members.filter((m) => m.organizationId === where.organizationId).map((m) => ({ userId: m.userId }));
      },
    },
  };
  return { db, rows };
}

beforeAll(() => {
  process.env.PORTAL_JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
});

describe('portal secret', () => {
  it('has no fallback to other application secrets', () => {
    const keep = { p: process.env.PORTAL_JWT_SECRET, a: process.env.AUTH_SECRET, j: process.env.JWT_SECRET };
    delete process.env.PORTAL_JWT_SECRET;
    process.env.AUTH_SECRET = 'a-very-long-auth-secret-a-very-long-auth-secret';
    process.env.JWT_SECRET = 'a-very-long-jwt-secret-a-very-long-jwt-secret';
    expect(getPortalJwtSecret()).toBeNull();
    process.env.PORTAL_JWT_SECRET = 'too-short';
    expect(getPortalJwtSecret()).toBeNull();
    process.env.PORTAL_JWT_SECRET = keep.p;
    if (keep.a === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = keep.a;
    if (keep.j === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = keep.j;
  });
  it('refuses to sign an active token without a session id', async () => {
    await expect(signPortalToken({ sub: 'u', email: 'a@b.c', stage: 'active' })).rejects.toThrow();
  });
});

describe('portal session store', () => {
  it('stores only a hash of the session id and never the raw value or any token', async () => {
    const { db, rows } = fakeDb();
    const { sid } = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sidHash).toBe(hashSid(sid));
    expect(JSON.stringify(rows)).not.toContain(sid);
    expect(rows[0]?.channel).toBe('ORG_PORTAL');
    expect(rows[0]?.organizationId).toBe('orgA');
  });

  it('active session is ok; unknown, other-user, revoked and expired are not', async () => {
    const { db, rows } = fakeDb();
    const { sid } = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    expect(await checkPortalSession(sid, 'u1', db)).toBe('ok');
    expect(await checkPortalSession('nope', 'u1', db)).toBe('missing');
    expect(await checkPortalSession(undefined, 'u1', db)).toBe('missing');
    expect(await checkPortalSession(sid, 'u2', db)).toBe('mismatch');
    expect(await checkPortalSession(sid, 'u1', db, new Date(Date.now() + 9 * 3600_000))).toBe('expired');
    expect(rows[0]?.status).toBe('EXPIRED');
    const b = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    expect(await revokePortalSession(b.sid, 'logout', db)).toBe(true);
    expect(await checkPortalSession(b.sid, 'u1', db)).toBe('revoked');
    expect(await revokePortalSession(b.sid, 'logout', db)).toBe(false);
  });

  it('logout revokes only that session', async () => {
    const { db } = fakeDb();
    const a = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    const b = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    await revokePortalSession(a.sid, 'logout', db);
    expect(await checkPortalSession(a.sid, 'u1', db)).toBe('revoked');
    expect(await checkPortalSession(b.sid, 'u1', db)).toBe('ok');
  });

  it('password change / OTP abuse revoke every session of the user, optionally keeping one', async () => {
    const { db } = fakeDb();
    const a = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    const b = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    const other = await createPortalSession({ userId: 'u2', organizationId: 'orgA' }, db);
    expect(await revokePortalSessionsForUser('u1', 'otp_abuse', { exceptSid: b.sid }, db)).toBe(1);
    expect(await checkPortalSession(a.sid, 'u1', db)).toBe('revoked');
    expect(await checkPortalSession(b.sid, 'u1', db)).toBe('ok');
    expect(await revokePortalSessionsForUser('u1', 'password_changed', {}, db)).toBe(1);
    expect(await checkPortalSession(b.sid, 'u1', db)).toBe('revoked');
    expect(await checkPortalSession(other.sid, 'u2', db)).toBe('ok');
  });

  it('suspending an organisation revokes its members\' sessions and no one else\'s', async () => {
    const { db } = fakeDb([{ organizationId: 'orgA', userId: 'u1' }, { organizationId: 'orgA', userId: 'u2' }, { organizationId: 'orgB', userId: 'u3' }]);
    const s1 = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    const s2 = await createPortalSession({ userId: 'u2', organizationId: null }, db);
    const s3 = await createPortalSession({ userId: 'u3', organizationId: 'orgB' }, db);
    expect(await revokePortalSessionsForOrganization('orgA', 'organization_suspended', db)).toBe(2);
    expect(await checkPortalSession(s1.sid, 'u1', db)).toBe('revoked');
    expect(await checkPortalSession(s2.sid, 'u2', db)).toBe('revoked');
    expect(await checkPortalSession(s3.sid, 'u3', db)).toBe('ok');
  });

  it('removing a member from one organisation leaves their session for another organisation alone', async () => {
    const { db } = fakeDb();
    const inA = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    const inB = await createPortalSession({ userId: 'u1', organizationId: 'orgB' }, db);
    await revokePortalSessionsForUser('u1', 'member_deactivated', { organizationId: 'orgA' }, db);
    expect(await checkPortalSession(inA.sid, 'u1', db)).toBe('revoked');
    expect(await checkPortalSession(inB.sid, 'u1', db)).toBe('ok');
  });
});

describe('portal guard token lookup', () => {
  const tok = (p: Parameters<typeof signPortalToken>[0], age?: number) => signPortalToken(p, age);

  it('accepts an active token whose session is live', async () => {
    const { db } = fakeDb();
    const { sid } = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    const r = await lookupPortalSession(await tok({ sub: 'u1', email: 'a@b.c', stage: 'active', sid }), db);
    expect(r.ok).toBe(true);
  });

  it('a revoked token (valid signature, not expired) gets no access', async () => {
    const { db } = fakeDb();
    const { sid } = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    const token = await tok({ sub: 'u1', email: 'a@b.c', stage: 'active', sid });
    await revokePortalSession(sid, 'logout', db);
    expect(await lookupPortalSession(token, db)).toEqual({ ok: false, reason: 'revoked' });
  });

  it('an expired JWT gets no access', async () => {
    const { db } = fakeDb();
    const { sid } = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    const token = await tok({ sub: 'u1', email: 'a@b.c', stage: 'active', sid }, 1);
    await new Promise((r) => setTimeout(r, 2100));
    expect(await lookupPortalSession(token, db)).toEqual({ ok: false, reason: 'INVALID_TOKEN' });
  });

  it('a token whose session row expired gets no access', async () => {
    const { db } = fakeDb();
    const { sid } = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    const token = await tok({ sub: 'u1', email: 'a@b.c', stage: 'active', sid });
    expect(await lookupPortalSession(token, db, new Date(Date.now() + 9 * 3600_000))).toEqual({ ok: false, reason: 'expired' });
  });

  it('a token for a session id that was never issued, or issued to someone else, gets no access', async () => {
    const { db } = fakeDb();
    const { sid } = await createPortalSession({ userId: 'u1', organizationId: 'orgA' }, db);
    expect(await lookupPortalSession(await tok({ sub: 'u1', email: 'a@b.c', stage: 'active', sid: 'forged' }), db)).toEqual({ ok: false, reason: 'missing' });
    expect(await lookupPortalSession(await tok({ sub: 'u2', email: 'x@y.z', stage: 'active', sid }), db)).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('otp_pending tokens need no session; garbage and empty are refused', async () => {
    const { db } = fakeDb();
    const pending = await tok({ sub: 'u1', email: 'a@b.c', stage: 'otp_pending' }, 600);
    expect((await lookupPortalSession(pending, db)).ok).toBe(true);
    expect(await lookupPortalSession('not.a.jwt', db)).toEqual({ ok: false, reason: 'INVALID_TOKEN' });
    expect(await lookupPortalSession(null, db)).toEqual({ ok: false, reason: 'NO_TOKEN' });
  });
});

describe('organisation scope', () => {
  const m = (organizationId: string, status = 'ACTIVE', isActive = true) => ({ organizationId, isActive, organization: { status } });

  it('no preference → first live membership', () => {
    expect(pickLiveMembership([m('A'), m('B')])?.organizationId).toBe('A');
  });
  it('asking for an organisation the user is not a member of is refused, not ignored', () => {
    expect(pickLiveMembership([m('A')], 'B')).toBeNull();
  });
  it('asking for one of the user\'s own organisations works', () => {
    expect(pickLiveMembership([m('A'), m('B')], 'B')?.organizationId).toBe('B');
  });
  it('a suspended organisation or a deactivated membership is never live', () => {
    expect(pickLiveMembership([m('A', 'SUSPENDED')])).toBeNull();
    expect(pickLiveMembership([m('A', 'ACTIVE', false)])).toBeNull();
    expect(pickLiveMembership([m('A', 'SUSPENDED'), m('B')], 'A')).toBeNull();
    expect(pickLiveMembership([m('A', 'SUSPENDED'), m('B')])?.organizationId).toBe('B');
  });
});
