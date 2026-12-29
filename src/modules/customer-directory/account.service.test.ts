import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';

import { editAccount, type AccountDeps } from './account.service.js';
import { DATASETS, listRecords } from './records.service.js';

const REASON = 'ফোনে অনুরোধ করেছেন, যাচাই করা হয়েছে';
const ADMIN = { id: 'admin', role: 'ADMIN' as const };
const SUPPORT = { id: 'support', role: 'SUPPORT' as const };

function setup(role = 'CUSTOMER', taken = false) {
  const update = vi.fn(() => Promise.resolve({}));
  const revoke = vi.fn(() => Promise.resolve({ count: 1 }));
  const user = { id: 'u1', role, email: 'a@x.com', phone: '8801712345678', status: 'ACTIVE', customerProfile: { id: 'c1', displayName: 'রহিম', primaryVillageName: null }, doctorProfile: null, aiTechnicianProfile: null, healthWorkerProfile: null };
  const db = {
    user: { findUnique: () => Promise.resolve(user), findUniqueOrThrow: () => Promise.resolve(user), findFirst: () => Promise.resolve(taken ? { id: 'u2' } : null), update },
    customerProfile: { findUnique: () => Promise.resolve(null), update },
    walletAccount: { findUnique: () => Promise.resolve(null) },
    userSession: { updateMany: revoke },
    refreshToken: { updateMany: revoke },
    $transaction: (work: Promise<unknown>[]) => Promise.all(work),
  } as unknown as PrismaClient;
  const audit = vi.fn(() => Promise.resolve());
  const deps: AccountDeps = { db, audit, now: () => new Date('2026-12-24T00:00:00Z') };
  return { deps, update, revoke, audit, db };
}

describe('editAccount', () => {
  it('is closed to support and to staff accounts', async () => {
    expect(await editAccount(SUPPORT, 'u1', { displayName: 'করিম', reason: REASON }, setup().deps)).toMatchObject({ ok: false, status: 403 });
    expect(await editAccount(ADMIN, 'u1', { displayName: 'করিম', reason: REASON }, setup('ADMIN').deps)).toMatchObject({ ok: false, status: 404 });
  });

  it('keeps sessions when only the name changes, and ends them when a sign-in detail changes', async () => {
    const name = setup();
    expect(await editAccount(ADMIN, 'u1', { displayName: 'করিম', reason: REASON }, name.deps)).toMatchObject({ ok: true, value: { changed: ['displayName'], signedOut: false } });
    expect(name.revoke).not.toHaveBeenCalled();
    const phone = setup();
    expect(await editAccount(ADMIN, 'u1', { phone: '01812345678', reason: REASON }, phone.deps)).toMatchObject({ ok: true, value: { changed: ['phone'], signedOut: true } });
    expect(phone.revoke).toHaveBeenCalledTimes(2);
  });

  it('refuses a number in use, no way to sign in, unknown fields and a missing reason', async () => {
    expect(await editAccount(ADMIN, 'u1', { phone: '01812345678', reason: REASON }, setup('CUSTOMER', true).deps)).toMatchObject({ code: 'PHONE_TAKEN' });
    expect(await editAccount(ADMIN, 'u1', { phone: '', email: '', reason: REASON }, setup().deps)).toMatchObject({ code: 'NO_SIGN_IN' });
    expect(await editAccount(ADMIN, 'u1', { role: 'ADMIN', reason: REASON }, setup().deps)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(await editAccount(ADMIN, 'u1', { displayName: 'করিম', reason: 'x' }, setup().deps)).toMatchObject({ code: 'REASON_REQUIRED' });
  });

  it('never writes the full number or email to the log', async () => {
    const s = setup();
    await editAccount(ADMIN, 'u1', { phone: '01812345678', email: 'karim@x.com', reason: REASON }, s.deps);
    const logged = JSON.stringify(s.audit.mock.calls);
    expect(logged).not.toMatch(/8801712345678|8801812345678|karim@x\.com|a@x\.com/);
  });
});

it('keeps private datasets from support, and answers 404 for unknown ones', async () => {
  const { db } = setup();
  for (const key of ['prescriptions', 'documents', 'sessions', 'logins', 'farmFinance', 'health', 'adminLog', 'earnings'] as const) {
    expect(DATASETS[key]).toMatchObject({ private: true });
    expect(await listRecords(SUPPORT, 'u1', key, {}, db)).toMatchObject({ ok: false, status: 403 });
  }
  expect(await listRecords(ADMIN, 'u1', 'constructor', {}, db)).toMatchObject({ ok: false, status: 404 });
});
