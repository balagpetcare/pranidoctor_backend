/**
 * Rate limits on the semen company portal.
 *
 * Two things are proven here and nothing else: the surface a request is charged to is decided by method and
 * path (so the polling table cannot be starved by — or starve — the read budget), and a spent budget answers
 * 429 `RATE_LIMITED` without serving the request. The windows are shortened through the override hook rather
 * than by firing six hundred requests.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';

import type { PortalActor } from './portal-auth.service.js';
import { seedCompanyPortal, openPortalTestDb, resetPortalTables, actorFor, type SeededCompany } from './semen-portal.harness.js';
import {
  SEMEN_LIVE_LIMIT_PER_HOUR,
  SEMEN_READ_LIMIT_PER_HOUR,
  SEMEN_WRITE_LIMIT_PER_MINUTE,
  enforceSemenRateLimit,
  semenSurfaceOf,
} from './semen-rate-limit.js';

const BASE_URL = 'http://localhost/api/portal/semen';
const request = (path: string, method = 'GET'): Request => new Request(`${BASE_URL}${path}`, { method });

describe('semenSurfaceOf', () => {
  it('charges reads to the read budget, mutations to the write budget and the live table to its own', () => {
    expect(semenSurfaceOf(request('/usage/live'))).toBe('live');
    expect(semenSurfaceOf(request('/usage/live?from=2026-12-01'))).toBe('live');
    expect(semenSurfaceOf(request('/usage'))).toBe('read');
    expect(semenSurfaceOf(request('/usage/aggregate'))).toBe('read');
    expect(semenSurfaceOf(request('/bulls'))).toBe('read');
    expect(semenSurfaceOf(request('/bulls', 'POST'))).toBe('write');
    expect(semenSurfaceOf(request('/stock/correction', 'POST'))).toBe('write');
    expect(semenSurfaceOf(request('/technicians/abc/end', 'POST'))).toBe('write');
    expect(semenSurfaceOf(request('/bulls', 'HEAD'))).toBe('read');
  });

  it('charges the live path to the live budget whatever the method, because only GET is routed there', () => {
    expect(semenSurfaceOf(request('/usage/live', 'POST'))).toBe('live');
    expect(semenSurfaceOf(request('/usage/live/', 'POST'))).toBe('live');
  });
});

describe('semen portal rate limit', () => {
  let prisma: PrismaClient;
  let brac: SeededCompany;

  beforeAll(async () => {
    prisma = openPortalTestDb();
    await resetPortalTables(prisma);
    ({ brac } = await seedCompanyPortal(prisma));
  }, 120_000);

  afterAll(async () => {
    await resetPortalTables(prisma);
    await prisma.$disconnect();
  }, 60_000);

  /**
   * The access log is neither cascaded by `resetPortalTables` (it has no relation to `User`) nor cleared between
   * runs, so every case takes a member id of its own and can never inherit another case's budget.
   */
  let memberSeq = 0;
  const freshActor = (): PortalActor => {
    memberSeq += 1;
    return { ...actorFor(brac), userId: `rate-${Date.now().toString(36)}-${memberSeq}` };
  };

  it('serves up to the budget and then answers 429 RATE_LIMITED', async () => {
    const actor = freshActor();
    expect(await enforceSemenRateLimit(actor, request('/bulls'), { limit: 2 })).toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/bulls'), { limit: 2 })).toBeNull();
    const blocked = await enforceSemenRateLimit(actor, request('/bulls'), { limit: 2 });
    expect(blocked).not.toBeNull();
    expect(blocked!.status).toBe(429);
    expect(await blocked!.json()).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
  });

  it('does not log the throttled request, so a retry cannot extend its own window', async () => {
    const actor = freshActor();
    const logged = () =>
      prisma.portalAccessEvent.count({
        where: { userId: actor.userId, kind: 'SEMEN_VIEW', dataset: 'semen:read' },
      });
    expect(await logged()).toBe(0);
    expect(await enforceSemenRateLimit(actor, request('/bulls'), { limit: 1, windowMs: 3_600_000 })).toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/bulls'), { limit: 1 })).not.toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/bulls'), { limit: 1 })).not.toBeNull();
    expect(await logged()).toBe(1);
  });

  it('gives the live table its own budget, untouched by reads and writes', async () => {
    const actor = freshActor();
    expect(await enforceSemenRateLimit(actor, request('/stock/production', 'POST'), { limit: 1 })).toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/stock/production', 'POST'), { limit: 1 })).not.toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/bulls'), { limit: 1 })).toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/bulls'), { limit: 1 })).not.toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/usage/live'), { limit: 2 })).toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/usage/live'), { limit: 2 })).toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/usage/live'), { limit: 2 })).not.toBeNull();
  });

  it('closes the window: an entry older than the window no longer counts', async () => {
    const actor = freshActor();
    expect(await enforceSemenRateLimit(actor, request('/dashboard'), { limit: 1, windowMs: 50 })).toBeNull();
    expect(await enforceSemenRateLimit(actor, request('/dashboard'), { limit: 1, windowMs: 50 })).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(await enforceSemenRateLimit(actor, request('/dashboard'), { limit: 1, windowMs: 50 })).toBeNull();
  });

  it('counts per member, so one heavy member cannot throttle a colleague', async () => {
    const mine = freshActor();
    const colleague = freshActor();
    expect(await enforceSemenRateLimit(mine, request('/alerts'), { limit: 1 })).toBeNull();
    expect(await enforceSemenRateLimit(mine, request('/alerts'), { limit: 1 })).not.toBeNull();
    expect(await enforceSemenRateLimit(colleague, request('/alerts'), { limit: 1 })).toBeNull();
  });

  it('ships budgets wide enough for the polling screen', () => {
    // 15 s polling is 240 requests an hour; the live budget must hold several screens' worth before it bites.
    expect(SEMEN_LIVE_LIMIT_PER_HOUR).toBeGreaterThanOrEqual(4 * 240);
    expect(SEMEN_READ_LIMIT_PER_HOUR).toBeGreaterThanOrEqual(10 * 60);
    expect(SEMEN_WRITE_LIMIT_PER_MINUTE).toBeGreaterThanOrEqual(30);
  });
});
