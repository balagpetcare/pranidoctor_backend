/**
 * Structural gate for the technician side of the semen company portal.
 *
 * The company plane has a behavioural cross-tenant suite; this plane is guarded by shape, because the two rules
 * that would silently break it cannot be seen from a response body:
 *
 *   1. every company-* technician route is guarded — a handler that forgets `requireMobileAiTechnicianActor`
 *      answers with somebody else's data, and no test of the good path would notice;
 *   2. a route is only wired to the handler and the service named in `ROUTES` below, so a route cannot appear
 *      without a decision about which service it calls, and a handler cannot be left unreachable.
 *
 * The isolation itself (a foreign link or issue id is 404, another technician's shelf is empty) is proven against
 * the real database in `semen-technician-app.test.ts`; this file proves the wiring that test cannot see.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ROUTES_DIR = join(SRC, 'legacy/web/routes/mobile/ai-technician');
const ADAPTER_FILE = join(SRC, 'modules/auth/compat/mobile-semen-company.adapter.ts');
const ADAPTER_SPECIFIER = '@auth/compat/mobile-semen-company.adapter.js';

type Route = { method: 'GET' | 'POST'; handler: string; service: string };

/** The whole technician surface, one line per route file. Adding a route without adding it here fails. */
const ROUTES: Record<string, Route> = {
  'company-links': { method: 'GET', handler: 'handleTechnicianCompanyLinks', service: 'technicianLinks' },
  'company-links/apply': { method: 'POST', handler: 'handleTechnicianCompanyApply', service: 'applyToCompany' },
  'joinable-companies': {
    method: 'GET',
    handler: 'handleTechnicianJoinableCompanies',
    service: 'listJoinableCompanies',
  },
  'company-links/[linkId]/respond': {
    method: 'POST',
    handler: 'handleTechnicianCompanyLinkRespond',
    service: 'respondToLink',
  },
  'company-links/[linkId]/end': { method: 'POST', handler: 'handleTechnicianCompanyLinkEnd', service: 'technicianEndLink' },
  'company-issues': { method: 'GET', handler: 'handleTechnicianCompanyIssues', service: 'technicianIssues' },
  'company-issues/[issueId]/confirm': {
    method: 'POST',
    handler: 'handleTechnicianCompanyIssueConfirm',
    service: 'confirmIssue',
  },
  'company-stock': { method: 'GET', handler: 'handleTechnicianCompanyStock', service: 'technicianCompanyStock' },
  'company-stock/[lotId]': {
    method: 'GET',
    handler: 'handleTechnicianCompanyStockLot',
    service: 'technicianLotDetail',
  },
  'company-stock/[lotId]/use': {
    method: 'POST',
    handler: 'handleTechnicianCompanyStockUse',
    service: 'technicianUseStraws',
  },
  'company-stock/[lotId]/damage': {
    method: 'POST',
    handler: 'handleTechnicianCompanyStockDamage',
    service: 'technicianDamageStraws',
  },
};

function routeFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) routeFiles(full, out);
    else if (name === 'route.ts') out.push(full);
  }
  return out;
}

const routeKey = (file: string): string =>
  relative(ROUTES_DIR, file).replace(/\\/g, '/').replace(/\/route\.ts$/, '');

/** The technician's company lane: every route under these segments is declared in `ROUTES`. */
const LANE = ['company-links', 'company-issues', 'company-stock', 'joinable-companies'];

const companyRoutes = (): string[] =>
  routeFiles(ROUTES_DIR)
    .map(routeKey)
    .filter((key) => LANE.includes(key.split('/')[0]!))
    .sort();

const adapterSource = readFileSync(ADAPTER_FILE, 'utf8');

/** The body of one exported handler: from its declaration to the next export. */
function handlerBody(name: string): string {
  const start = adapterSource.indexOf(`export async function ${name}(`);
  if (start === -1) throw new Error(`${name} is not exported by the technician adapter`);
  const next = adapterSource.indexOf('\nexport ', start + 1);
  return adapterSource.slice(start, next === -1 ? undefined : next);
}

const exportedHandlers = [...adapterSource.matchAll(/^export async function (\w+)\(/gm)].map((m) => m[1]!);

describe('technician company routes', () => {
  it('finds the route files it is meant to check', () => {
    expect(companyRoutes().length).toBeGreaterThanOrEqual(5);
    expect(exportedHandlers.length).toBeGreaterThanOrEqual(5);
  });

  it('has a declared handler and service for every company route, and no stale declaration', () => {
    const discovered = companyRoutes();
    const declared = Object.keys(ROUTES).sort();
    expect(discovered, `routes without a declaration: ${discovered.filter((r) => !ROUTES[r]).join(', ')}`).toEqual(declared);
  });

  it.each(Object.entries(ROUTES))('%s exports exactly the declared method from the declared handler', (key, route) => {
    const text = readFileSync(join(ROUTES_DIR, `${key}/route.ts`), 'utf8').trim();
    const match = /^export \{ (\w+) as (GET|POST) \} from '([^']+)';$/.exec(text);
    expect(match, `unexpected route file shape: ${text}`).not.toBeNull();
    expect(match![1]).toBe(route.handler);
    expect(match![2]).toBe(route.method);
    expect(match![3]).toBe(ADAPTER_SPECIFIER);
  });

  it.each(Object.entries(ROUTES))('%s guards the request before it reads anything', (key, route) => {
    const body = handlerBody(route.handler);
    const firstStatement = body.slice(body.indexOf('{') + 1).trim().split('\n')[0]?.trim() ?? '';
    expect(firstStatement, `${route.handler} must start with the technician guard`).toContain(
      'requireMobileAiTechnicianActor(request)',
    );
    expect(body).toContain('if (!auth.ok) return auth.response;');
  });

  it.each(Object.entries(ROUTES))('%s calls its declared service with the session user, never an id from request', (key, route) => {
    const body = handlerBody(route.handler);
    expect(body, `${route.handler} must call ${route.service}`).toContain(`${route.service}(auth.ctx.userId`);
    // The organisation is not part of the technician plane at all: a handler that names one is a scoping bug.
    expect(body.toLowerCase()).not.toContain('organizationid');
  });

  it('leaves no exported technician handler unreachable', () => {
    const routed = new Set(Object.values(ROUTES).map((r) => r.handler));
    expect(exportedHandlers.filter((name) => !routed.has(name))).toEqual([]);
  });

  it('derives the technician from the bearer token only, never from a query or body id', () => {
    for (const name of exportedHandlers) {
      const body = handlerBody(name);
      expect(body).not.toMatch(/searchParams\.get\(['"](?:userId|technicianId|technicianProfileId)['"]\)/);
      expect(body).not.toMatch(/params[?.[\]]*\[?['"](?:userId|technicianId)['"]/);
    }
  });
});
