/**
 * Rate limits for the semen company portal.
 *
 * Counted from the portal access log rather than kept in memory, so the budget holds across processes and
 * restarts — an in-memory counter lets a user double their allowance by landing on a second instance. The price
 * is one insert and one count per request, and the count rides the existing `(userId, kind, createdAt)` index.
 *
 * Three budgets, because three very different request shapes share this surface:
 *   - `read`  — lists, detail pages, the dashboard;
 *   - `live`  — the live usage table, which polls while it is open, so it must not eat the read budget;
 *   - `write` — anything that changes state, in a one-minute window.
 *
 * A throttled request is answered and **not** logged: logging it would extend its own window, so a retrying
 * client would stay blocked for as long as it kept retrying.
 */
import type { PortalActor } from './portal-auth.service.js';
import { jsonError } from '../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../shared/database/prisma.js';


export const SEMEN_READ_LIMIT_PER_HOUR = 600;
/** 15 s polling for five hours, or 30 s polling for ten — the page is meant to be left open. */
export const SEMEN_LIVE_LIMIT_PER_HOUR = 1200;
export const SEMEN_WRITE_LIMIT_PER_MINUTE = 60;

export type SemenSurface = 'read' | 'live' | 'write';

interface Rule { kind: 'SEMEN_VIEW' | 'SEMEN_WRITE'; windowMs: number; limit: number; unit: string }

const RULES: Record<SemenSurface, Rule> = {
  read: { kind: 'SEMEN_VIEW', windowMs: 3_600_000, limit: SEMEN_READ_LIMIT_PER_HOUR, unit: 'hour' },
  live: { kind: 'SEMEN_VIEW', windowMs: 3_600_000, limit: SEMEN_LIVE_LIMIT_PER_HOUR, unit: 'hour' },
  write: { kind: 'SEMEN_WRITE', windowMs: 60_000, limit: SEMEN_WRITE_LIMIT_PER_MINUTE, unit: 'minute' },
};

/** Which budget a request belongs to, decided by its method and its path and by nothing the caller controls. */
export function semenSurfaceOf(request: Request): SemenSurface {
  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  if (path.endsWith('/usage/live')) return 'live';
  const method = request.method.toUpperCase();
  return method === 'GET' || method === 'HEAD' ? 'read' : 'write';
}

export interface SemenRateLimitOverrides { limit?: number; windowMs?: number }

/**
 * Reserves one request from the budget. Returns the 429 response when the budget is spent, `null` when the
 * request may run. The overrides exist for tests: production always reads the table above.
 */
export async function enforceSemenRateLimit(
  actor: PortalActor,
  request: Request,
  overrides: SemenRateLimitOverrides = {},
): Promise<Response | null> {
  const surface = semenSurfaceOf(request);
  const rule = RULES[surface];
  const limit = overrides.limit ?? rule.limit;
  const windowMs = overrides.windowMs ?? rule.windowMs;
  const dataset = `semen:${surface}`;
  const prisma = getPrisma();

  const used = await prisma.portalAccessEvent.count({
    where: {
      userId: actor.userId,
      kind: rule.kind,
      dataset,
      createdAt: { gte: new Date(Date.now() - windowMs) },
    },
  });
  if (used >= limit) {
    return jsonError(
      'RATE_LIMITED',
      `এই পোর্টালে ${rule.unit === 'hour' ? 'ঘণ্টায়' : 'মিনিটে'} সর্বোচ্চ ${limit}টি ${surface === 'write' ? 'পরিবর্তন' : 'অনুরোধ'} করা যায়। কিছুক্ষণ পরে আবার চেষ্টা করুন।`,
      429,
    );
  }
  await prisma.portalAccessEvent.create({
    data: { userId: actor.userId, organizationId: actor.organization.id, kind: rule.kind, dataset },
  });
  return null;
}
