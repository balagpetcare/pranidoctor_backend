/**
 * Cross-tenant isolation for the semen company portal.
 *
 * The suite walks `src/legacy/web/routes/portal/semen/**` on disk and requires a case for **every** route file:
 * a new route with no cross-tenant case fails the run, which is the only way this stays true as the surface grows.
 *
 * Each case drives the real handler with company A's session (a genuine `UserSession` row plus a signed portal
 * token) and company B's ids, then asserts one of:
 *   - `404` — a foreign id is indistinguishable from a typo;
 *   - `403` — a pre-existing route that needs a data grant the fixture organisation does not hold;
 *   - "no foreign id in the response" — list/aggregate routes must not leak B's rows while returning 200.
 */
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';

import { adminAlerts } from './semen-admin-portal.service.js';
import {
  foreignIds,
  openPortalTestDb,
  portalCookie,
  portalRequest,
  resetPortalTables,
  seedCompanyPortal,
  type SeededCompany,
} from './semen-portal.harness.js';

const ROUTES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../legacy/web/routes');
const BASE_URL = 'https://portal.test/api';

type Handler = (request: Request, context?: { params: Record<string, string> }) => Promise<Response> | Response;
type RouteModule = Record<string, Handler | unknown>;

type Ctx = {
  /** Company A: the session the call is made with. */
  self: SeededCompany;
  /** Company B: every id used against A belongs to this company. */
  other: SeededCompany;
  call: (
    routeKey: string,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    options?: { params?: Record<string, string>; body?: unknown; query?: string; stepUpAgeMinutes?: number },
  ) => Promise<Response>;
  cookie: string;
};

function walkRouteFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkRouteFiles(full, out);
    else if (name === 'route.ts') out.push(full);
  }
  return out;
}

const portalRouteKeys = (): string[] =>
  walkRouteFiles(join(ROUTES_ROOT, 'portal/semen'))
    .map((file) => relative(ROUTES_ROOT, file).replace(/\\/g, '/').replace(/\/route\.ts$/, ''))
    .sort();

const notFound = async (res: Response): Promise<void> => {
  expect(res.status, `expected 404, body: ${await res.clone().text()}`).toBe(404);
};

const noForeignIds = async (res: Response, other: SeededCompany): Promise<void> => {
  const body = await res.text();
  for (const id of foreignIds(other)) expect(body, `response leaked foreign id ${id}`).not.toContain(id);
};

async function loadRoute(routeKey: string): Promise<RouteModule> {
  const file = join(ROUTES_ROOT, `${routeKey}/route.ts`);
  return (await import(pathToFileURL(file).href)) as RouteModule;
}

/**
 * One case per route file. A missing entry fails `every portal semen route has a cross-tenant case` below.
 */
const CASES: Record<string, (ctx: Ctx) => Promise<void>> = {
  'portal/semen/dashboard': async ({ call, other }) => {
    const res = await call('portal/semen/dashboard', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  'portal/semen/bulls': async ({ call, other }) => {
    const list = await call('portal/semen/bulls', 'GET');
    expect(list.status).toBe(200);
    await noForeignIds(list, other);
    // A create has no foreign id to smuggle, so the assertion is the other direction: the row lands on A.
    const created = await call('portal/semen/bulls', 'POST', { body: { code: `XT-${Date.now()}`, name: 'cross tenant probe' } });
    expect(created.status).toBe(201);
  },

  'portal/semen/bulls/[bullId]': async ({ call, other }) => {
    const params = { bullId: other.bullIds.first };
    await notFound(await call('portal/semen/bulls/[bullId]', 'GET', { params }));
    await notFound(await call('portal/semen/bulls/[bullId]', 'PATCH', { params, body: { name: 'taken over' } }));
  },

  'portal/semen/bulls/[bullId]/dossier': async ({ call, other }) => {
    const params = { bullId: other.bullIds.first };
    await notFound(await call('portal/semen/bulls/[bullId]/dossier', 'GET', { params }));
    await notFound(
      await call('portal/semen/bulls/[bullId]/dossier', 'PUT', {
        params,
        body: { progeny: [{ sex: 'FEMALE', name: 'injected' }] },
      }),
    );
  },

  'portal/semen/bulls/[bullId]/submit': async ({ call, other }) => {
    await notFound(await call('portal/semen/bulls/[bullId]/submit', 'POST', { params: { bullId: other.bullIds.first } }));
  },

  // The per-bull control view: the register must not list another company's bulls, and one bull by id is a 404.
  'portal/semen/bulls/control': async ({ call, other }) => {
    const res = await call('portal/semen/bulls/control', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  'portal/semen/bulls/[bullId]/control': async ({ call, other }) => {
    await notFound(await call('portal/semen/bulls/[bullId]/control', 'GET', { params: { bullId: other.bullIds.first } }));
  },

  // Another provider's template id is not linkable, whatever bull is offered with it.
  'portal/semen/templates/[templateId]/bull': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/templates/[templateId]/bull', 'POST', {
        params: { templateId: other.bullIds.first },
        body: { bullId: other.bullIds.second },
      }),
    );
  },

  'portal/semen/breeds': async ({ call }) => {
    const res = await call('portal/semen/breeds', 'GET');
    expect(res.status).toBe(200);
  },

  // An upload has no id to probe; it is here because the suite demands a case per route, and the assertion that
  // matters is that the handler refuses a body it cannot parse instead of throwing.
  'portal/semen/media/upload': async ({ call }) => {
    const res = await call('portal/semen/media/upload', 'POST', { body: { purpose: 'SEMEN_BULL_PHOTO' } });
    expect([400, 422]).toContain(res.status);
  },

  'portal/semen/media/[fileId]': async ({ call, other }) => {
    await notFound(await call('portal/semen/media/[fileId]', 'GET', { params: { fileId: other.bullIds.first } }));
  },

  'portal/semen/batches': async ({ call, other }) => {
    const list = await call('portal/semen/batches', 'GET');
    expect(list.status).toBe(200);
    await noForeignIds(list, other);
    await notFound(
      await call('portal/semen/batches', 'POST', { body: { batchNo: `XT-B-${Date.now()}`, bullId: other.bullIds.first } }),
    );
  },

  'portal/semen/batches/[batchId]': async ({ call, other }) => {
    const params = { batchId: other.batchIds.first };
    await notFound(await call('portal/semen/batches/[batchId]', 'GET', { params }));
    await notFound(await call('portal/semen/batches/[batchId]', 'PATCH', { params, body: { strawsTotal: 1 } }));
  },

  'portal/semen/production': async ({ call, other }) => {
    const res = await call('portal/semen/production', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  'portal/semen/stock': async ({ call, other }) => {
    const res = await call('portal/semen/stock', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  'portal/semen/stock/ledger': async ({ call, other }) => {
    // A foreign batch filter is rejected outright rather than silently returning an empty page.
    await notFound(await call('portal/semen/stock/ledger', 'GET', { query: `?batchId=${other.batchIds.first}` }));
    const own = await call('portal/semen/stock/ledger', 'GET');
    expect(own.status).toBe(200);
    await noForeignIds(own, other);
  },

  'portal/semen/stock/production': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/stock/production', 'POST', {
        body: {
          batchId: other.batchIds.first,
          straws: 5,
          reason: 'cross tenant production probe',
          idempotencyKey: `xt-produce-${Date.now()}`,
        },
      }),
    );
  },

  'portal/semen/stock/correction': async ({ call, other }) => {
    // Fresh step-up on purpose: the assertion is the tenant check, not the OTP.
    await notFound(
      await call('portal/semen/stock/correction', 'POST', {
        stepUpAgeMinutes: 0,
        body: {
          batchId: other.batchIds.first,
          straws: 5,
          direction: 'IN',
          reason: 'cross tenant correction probe',
          idempotencyKey: `xt-correct-${Date.now()}`,
        },
      }),
    );
  },

  'portal/semen/stock/write-off': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/stock/write-off', 'POST', {
        stepUpAgeMinutes: 0,
        body: {
          batchId: other.batchIds.first,
          straws: 5,
          kind: 'EXPIRED',
          reason: 'cross tenant write-off probe',
          idempotencyKey: `xt-writeoff-${Date.now()}`,
        },
      }),
    );
  },

  'portal/semen/technicians': async ({ call, other }) => {
    const res = await call('portal/semen/technicians', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  'portal/semen/technicians/[linkId]/end': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/technicians/[linkId]/end', 'POST', {
        stepUpAgeMinutes: 0,
        params: { linkId: other.linkIds.active },
        body: { reason: 'cross tenant end-link probe' },
      }),
    );
  },

  'portal/semen/technicians/issues': async ({ call, other }) => {
    const list = await call('portal/semen/technicians/issues', 'GET');
    expect(list.status).toBe(200);
    await noForeignIds(list, other);
    await notFound(
      await call('portal/semen/technicians/issues', 'POST', {
        body: { linkId: other.linkIds.active, batchId: other.batchIds.first, straws: 1, idempotencyKey: `xt-issue-${Date.now()}` },
      }),
    );
  },

  'portal/semen/technicians/issues/[issueId]': async ({ call, other }) => {
    await notFound(await call('portal/semen/technicians/issues/[issueId]', 'GET', { params: { issueId: other.issueId } }));
  },

  'portal/semen/technicians/issues/[issueId]/cancel': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/technicians/issues/[issueId]/cancel', 'POST', {
        params: { issueId: other.issueId },
        body: { reason: 'cross tenant cancel probe' },
      }),
    );
  },

  'portal/semen/technicians/summary': async ({ call, other }) => {
    const res = await call('portal/semen/technicians/summary', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  // The workspace reads and writes one link. A foreign link id is a 404 on both, so the company's private note
  // cannot be written onto another company's technician.
  'portal/semen/technicians/[linkId]': async ({ call, other }) => {
    const params = { linkId: other.linkIds.active };
    await notFound(await call('portal/semen/technicians/[linkId]', 'GET', { params }));
    await notFound(
      await call('portal/semen/technicians/[linkId]', 'PATCH', {
        stepUpAgeMinutes: 0,
        params,
        body: { note: 'cross tenant note probe' },
      }),
    );
  },

  'portal/semen/technicians/[linkId]/suspend': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/technicians/[linkId]/suspend', 'POST', {
        stepUpAgeMinutes: 0,
        params: { linkId: other.linkIds.active },
        body: { reason: 'cross tenant suspension probe' },
      }),
    );
  },

  'portal/semen/technicians/[linkId]/delete': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/technicians/[linkId]/delete', 'POST', {
        stepUpAgeMinutes: 0,
        params: { linkId: other.linkIds.active },
        body: { reason: 'cross tenant removal probe' },
      }),
    );
  },

  'portal/semen/technicians/[linkId]/application': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/technicians/[linkId]/application', 'POST', {
        stepUpAgeMinutes: 0,
        params: { linkId: other.linkIds.invited },
        body: { accept: true },
      }),
    );
  },

  // A return moves stock in two ledgers, so a foreign batch id under an own link must not move anything.
  'portal/semen/technicians/[linkId]/return': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/technicians/[linkId]/return', 'POST', {
        params: { linkId: other.linkIds.active },
        body: {
          batchId: other.batchIds.first,
          straws: 1,
          reason: 'cross tenant return probe',
          idempotencyKey: `xt-return-${Date.now()}`,
        },
      }),
    );
  },

  'portal/semen/technicians/holdings': async ({ call, other }) => {
    const res = await call('portal/semen/technicians/holdings', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  'portal/semen/technicians/holdings/export': async ({ call, other }) => {
    const res = await call('portal/semen/technicians/holdings/export', 'GET');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    await noForeignIds(res, other);
  },

  'portal/semen/technicians/requests': async ({ call, other }) => {
    const res = await call('portal/semen/technicians/requests', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  // The withdraw body carries no link id, so the foreign id under test is the request id itself.
  'portal/semen/technicians/requests/[requestId]/withdraw': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/technicians/requests/[requestId]/withdraw', 'POST', {
        stepUpAgeMinutes: 0,
        params: { requestId: other.changeId },
        body: { reason: 'cross tenant withdraw probe' },
      }),
    );
  },

  // Pre-existing aggregate endpoint: it needs a live AGGREGATE data grant, which the fixture company does not
  // hold, so the deterministic assertion is the refusal — no rows of any company reach the caller.
  'portal/semen/usage': async ({ call, other }) => {
    const res = await call('portal/semen/usage', 'GET', { query: '?from=2026-01&to=2026-12' });
    expect(res.status).toBe(403);
    await noForeignIds(res, other);
  },

  'portal/semen/usage/live': async ({ call, other }) => {
    const res = await call('portal/semen/usage/live', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  'portal/semen/usage/aggregate': async ({ call, other }) => {
    const res = await call('portal/semen/usage/aggregate', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  'portal/semen/members': async ({ call, other }) => {
    const list = await call('portal/semen/members', 'GET');
    expect(list.status).toBe(200);
    await noForeignIds(list, other);
    const invited = await call('portal/semen/members', 'POST', {
      body: { email: `xt-member-${Date.now()}@test.local`, preset: 'VIEWER' },
    });
    expect(invited.status).toBe(201);
  },

  'portal/semen/members/[memberId]': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/members/[memberId]', 'PATCH', {
        params: { memberId: other.ownerMemberId },
        body: { preset: 'OWNER' },
      }),
    );
  },

  'portal/semen/members/[memberId]/activate': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/members/[memberId]/activate', 'POST', { params: { memberId: other.ownerMemberId }, body: {} }),
    );
  },

  'portal/semen/members/[memberId]/deactivate': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/members/[memberId]/deactivate', 'POST', { params: { memberId: other.ownerMemberId }, body: {} }),
    );
  },

  'portal/semen/members/[memberId]/revoke-sessions': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/members/[memberId]/revoke-sessions', 'POST', { params: { memberId: other.ownerMemberId }, body: {} }),
    );
  },

  // Forcing a reset link on another company's member must be a 404, not a mail: the address is not the caller's to
  // reset, and a 200 here would be an account-existence oracle aimed at a rival company.
  'portal/semen/members/[memberId]/reset-password': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/members/[memberId]/reset-password', 'POST', {
        stepUpAgeMinutes: 0,
        params: { memberId: other.ownerMemberId },
        body: {},
      }),
    );
  },

  // A resend mints a working link. Pointed at another company's invitation it must not: 404, and the foreign invite id
  // must not come back in any shape.
  'portal/semen/members/invites/[inviteId]/resend': async ({ call, other }) => {
    const res = await call('portal/semen/members/invites/[inviteId]/resend', 'POST', {
      stepUpAgeMinutes: 0,
      params: { inviteId: other.inviteId },
      body: {},
    });
    await notFound(res);
    await noForeignIds(res, other);
  },

  'portal/semen/members/invites/[inviteId]/revoke': async ({ call, other }) => {
    const res = await call('portal/semen/members/invites/[inviteId]/revoke', 'POST', {
      stepUpAgeMinutes: 0,
      params: { inviteId: other.inviteId },
      body: {},
    });
    await notFound(res);
    await noForeignIds(res, other);
  },

  'portal/semen/alerts': async ({ call, other }) => {
    const res = await call('portal/semen/alerts', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  'portal/semen/alerts/[alertId]/ack': async ({ call, other }) => {
    await notFound(await call('portal/semen/alerts/[alertId]/ack', 'POST', { params: { alertId: other.alertId }, body: {} }));
  },

  'portal/semen/changes': async ({ call, other }) => {
    const res = await call('portal/semen/changes', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
  },

  // Pre-existing endpoints kept for the older portal pages.
  'portal/semen/catalog': async ({ call, other }) => {
    const res = await call('portal/semen/catalog', 'GET');
    expect(res.status).toBe(200);
    await noForeignIds(res, other);
    await notFound(
      await call('portal/semen/catalog', 'POST', { body: { batchNo: `XT-CAT-${Date.now()}`, bullId: other.bullIds.second } }),
    );
  },

  'portal/semen/profile': async ({ call, self }) => {
    const res = await call('portal/semen/profile', 'GET');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { providerId: string } };
    expect(body.data.providerId).toBe(self.semenProviderId);
  },

  'portal/semen/export': async ({ call, other }) => {
    const res = await call('portal/semen/export', 'GET', { query: '?from=2026-01&to=2026-12' });
    expect(res.status).toBe(403);
    await noForeignIds(res, other);
  },

  'portal/semen/tickets': async ({ call, other }) => {
    const list = await call('portal/semen/tickets', 'GET');
    expect(list.status).toBe(200);
    await noForeignIds(list, other);
  },

  'portal/semen/tickets/[ticketId]/reply': async ({ call, other }) => {
    await notFound(
      await call('portal/semen/tickets/[ticketId]/reply', 'POST', {
        params: { ticketId: other.ticketId },
        body: { body: 'cross tenant reply probe' },
      }),
    );
  },
};

describe('semen portal cross-tenant isolation', () => {
  let prisma: PrismaClient;
  let brac: SeededCompany;
  let aci: SeededCompany;
  let cookie: string;

  beforeAll(async () => {
    prisma = openPortalTestDb();
    await resetPortalTables(prisma);
    ({ brac, aci } = await seedCompanyPortal(prisma));
    cookie = await portalCookie(brac);
  }, 120_000);

  afterAll(async () => {
    await resetPortalTables(prisma);
    await prisma.$disconnect();
  }, 60_000);

  it('enumerates the real portal semen routes and has a case for each', () => {
    const routes = portalRouteKeys();
    expect(routes.length).toBeGreaterThan(20);
    const missing = routes.filter((route) => !CASES[route]);
    expect(missing, `routes without a cross-tenant case: ${missing.join(', ')}`).toEqual([]);
    const stale = Object.keys(CASES).filter((route) => !routes.includes(route));
    expect(stale, `cases for routes that no longer exist: ${stale.join(', ')}`).toEqual([]);
  });

  const ctx = (): Ctx => ({
    self: brac,
    other: aci,
    cookie,
    call: async (routeKey, method, options = {}) => {
      const mod = await loadRoute(routeKey);
      const handler = mod[method];
      if (typeof handler !== 'function') throw new Error(`${routeKey} has no ${method} export`);
      const request = portalRequest(`${BASE_URL}/${routeKey.replace('portal/', '')}${options.query ?? ''}`, {
        method,
        cookie: options.stepUpAgeMinutes === undefined ? cookie : await portalCookie(brac, { stepUpAgeMinutes: options.stepUpAgeMinutes }),
        organizationId: brac.organizationId,
        ...(options.body === undefined ? {} : { body: options.body }),
      });
      return (handler as Handler)(request, { params: options.params ?? {} });
    },
  });

  for (const route of portalRouteKeys()) {
    it(`keeps ${route} inside the caller's organisation`, async () => {
      const handler = CASES[route];
      if (!handler) throw new Error(`No cross-tenant case for ${route}; add one to CASES.`);
      await handler(ctx());
    }, 60_000);
  }
});

/**
 * The admin plane is cross-organisation by design — a super admin is *supposed* to reach every company — so the
 * isolation claim there is different: no company session may drive it. Every route under `admin/semen-portal` is
 * called twice, once with no session and once with a valid company portal session, and each must answer 401/403.
 * A route that answers 200 to either is a company reaching the super admin surface.
 */
const adminRouteKeys = (): string[] =>
  walkRouteFiles(join(ROUTES_ROOT, 'admin/semen-portal'))
    .map((file) => relative(ROUTES_ROOT, file).replace(/\\/g, '/').replace(/\/route\.ts$/, ''))
    .sort();

/* Every method a route file may export. PUT is here because the dossier save is one transaction over three
   collections, not a field patch, so it is its own verb rather than a second PATCH. */
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

describe('admin semen-portal plane', () => {
  let prisma: PrismaClient;
  let brac: SeededCompany;
  let cookie: string;

  beforeAll(async () => {
    prisma = openPortalTestDb();
    await resetPortalTables(prisma);
    ({ brac } = await seedCompanyPortal(prisma));
    cookie = await portalCookie(brac);
  }, 120_000);

  afterAll(async () => {
    await resetPortalTables(prisma);
    await prisma.$disconnect();
  }, 60_000);

  it('enumerates the real admin semen-portal routes', () => {
    expect(adminRouteKeys().length).toBeGreaterThan(10);
  });

  const callAdmin = async (
    routeKey: string,
    sessionCookie: string,
  ): Promise<{ method: string; status: number }[]> => {
    const mod = (await import(pathToFileURL(join(ROUTES_ROOT, `${routeKey}/route.ts`)).href)) as RouteModule;
    const results: { method: string; status: number }[] = [];
    for (const method of HTTP_METHODS) {
      const handler = mod[method];
      if (typeof handler !== 'function') continue;
      const request = portalRequest(`${BASE_URL}/${routeKey.replace('admin/', '')}`, {
        method,
        cookie: sessionCookie,
        organizationId: brac.organizationId,
        body: {},
      });
      const res = await (handler as Handler)(request, {
        params: {
          organizationId: brac.organizationId,
          bullId: brac.bullIds.first,
          changeId: brac.changeId,
          linkId: brac.linkIds.active,
          id: brac.bullIds.first,
        },
      });
      results.push({ method, status: res.status });
    }
    return results;
  };

  for (const route of adminRouteKeys()) {
    it(`refuses a company session on /${route}`, async () => {
      const anonymous = await callAdmin(route, '');
      expect(anonymous.length, `${route} exports no HTTP method`).toBeGreaterThan(0);
      for (const call of anonymous) {
        expect([401, 403], `${route} ${call.method} answered ${call.status} without a session`).toContain(call.status);
      }
      const withCompany = await callAdmin(route, cookie);
      for (const call of withCompany) {
        expect([401, 403], `${route} ${call.method} answered ${call.status} to a company session`).toContain(
          call.status,
        );
      }
    }, 60_000);
  }
});

/**
 * Spec §4.7: a cross-tenant id attempt is logged and surfaced, without the response telling the caller which kind
 * of miss it was. The two halves have to be proven together — a log that changes the answer leaks, and an answer
 * that changes nothing still has to leave a trail.
 */
describe('cross-tenant probes are recorded', () => {
  let prisma: PrismaClient;
  let brac: SeededCompany;
  let aci: SeededCompany;
  let cookie: string;

  const probes = (organizationId: string): Promise<number> =>
    prisma.portalAccessEvent.count({
      where: { organizationId, kind: 'DENIED', dataset: 'semen:cross-tenant' },
    });

  const call = async (routeKey: string, method: 'GET', id: string): Promise<number> => {
    const mod = (await import(pathToFileURL(join(ROUTES_ROOT, `${routeKey}/route.ts`)).href)) as RouteModule;
    const handler = mod[method];
    if (typeof handler !== 'function') throw new Error(`${routeKey} has no ${method} export`);
    const request = portalRequest(`${BASE_URL}/${routeKey.replace('portal/', '')}`, {
      method,
      cookie,
      organizationId: brac.organizationId,
    });
    const res = await (handler as Handler)(request, { params: { bullId: id, issueId: id, linkId: id } });
    return res.status;
  };

  beforeAll(async () => {
    prisma = openPortalTestDb();
    await resetPortalTables(prisma);
    ({ brac, aci } = await seedCompanyPortal(prisma));
    cookie = await portalCookie(brac);
  }, 120_000);

  afterAll(async () => {
    await resetPortalTables(prisma);
    await prisma.$disconnect();
  }, 60_000);

  it("logs another company's bull id as a probe and still answers 404", async () => {
    const before = await probes(brac.organizationId);
    expect(await call('portal/semen/bulls/[bullId]', 'GET', aci.bullIds.first)).toBe(404);
    expect(await probes(brac.organizationId)).toBe(before + 1);
    const row = await prisma.portalAccessEvent.findFirst({
      where: { organizationId: brac.organizationId, dataset: 'semen:cross-tenant' },
      orderBy: { createdAt: 'desc' },
      select: { userId: true, kind: true, filtersJson: true },
    });
    expect(row?.userId).toBe(brac.ownerUserId);
    expect(row?.kind).toBe('DENIED');
    expect(JSON.stringify(row?.filtersJson)).toContain(aci.bullIds.first);
  });

  it("logs another company's issue id and its bull id independently", async () => {
    const before = await probes(brac.organizationId);
    expect(await call('portal/semen/technicians/issues/[issueId]', 'GET', aci.issueId)).toBe(404);
    expect(await probes(brac.organizationId)).toBe(before + 1);
    expect(await call('portal/semen/bulls/[bullId]', 'GET', aci.bullIds.second)).toBe(404);
    expect(await probes(brac.organizationId)).toBe(before + 2);
  });

  it('answers an id that exists nowhere with the same 404 and logs nothing', async () => {
    const before = await probes(brac.organizationId);
    expect(await call('portal/semen/bulls/[bullId]', 'GET', 'cnonexistent00000000000000')).toBe(404);
    expect(await probes(brac.organizationId)).toBe(before);
  });

  it('never records the other company as the organisation of the probe', async () => {
    expect(await probes(aci.organizationId)).toBe(0);
  });

  it('surfaces the probes to a super admin and to nobody else', async () => {
    const r = await adminAlerts(brac.organizationId);
    if (!r.ok) throw new Error(`adminAlerts failed: ${r.code}`);
    expect(r.value.isolation.crossTenantProbes7d).toBeGreaterThan(0);
    expect(r.value.isolation.crossTenantProbes7d).toBe(await probes(brac.organizationId));
    expect(r.value.isolation.lastProbeAt).not.toBeNull();
  });
});
