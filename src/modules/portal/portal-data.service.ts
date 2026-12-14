/**
 * What a company portal may read: aggregate usage of its own products only.
 *  - org scope is taken from the actor, never from the request;
 *  - a live AGGREGATE grant for the dataset is required;
 *  - cells under 5 are suppressed (with complementary suppression), at most two grouping dimensions,
 *    queries are rate-limited and every read is written to PortalAccessEvent.
 */
import { z } from 'zod';

import { getPrisma } from '../../shared/database/prisma.js';

import { MAX_DIMENSIONS, MIN_CELL, applyMinCell, dimensionsAllowed, isRateLimited, safeTotal, type Cell } from './aggregate-privacy.js';
import { findCoveringGrant, type Dataset } from './grants.service.js';
import type { PortalActor } from './portal-auth.service.js';
import { countRecentAccess, recordPortalAccess } from './portal-audit.js';

export type DataFail = { ok: false; status: number; code: string; message: string };
const fail = (status: number, code: string, message: string): DataFail => ({ ok: false, status, code, message });

const monthRe = /^\d{4}-\d{2}$/;
const querySchema = z.object({
  from: z.string().regex(monthRe),
  to: z.string().regex(monthRe),
  groupBy: z
    .string()
    .default('month')
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)),
});

export type UsageResult = {
  dimensions: string[];
  minCell: number;
  rows: Array<{ key: Record<string, string>; count: number | null; suppressed: boolean; extra?: Record<string, number | null> }>;
  total: number | null;
};

async function prelude(actor: PortalActor, dataset: Dataset, request: Request, raw: Record<string, string | undefined>, allowedDims: readonly string[]) {
  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', 'from/to must be YYYY-MM');
  const q = parsed.data;
  if (q.from > q.to) return fail(422, 'INVALID_INPUT', 'from must not be after to');
  if (!q.groupBy.every((d) => allowedDims.includes(d))) return fail(422, 'INVALID_DIMENSION', `groupBy: ${allowedDims.join(', ')}`);
  if (!dimensionsAllowed(q.groupBy)) return fail(422, 'TOO_MANY_DIMENSIONS', `At most ${MAX_DIMENSIONS} dimensions`);
  const grant = await findCoveringGrant(actor.organization.id, dataset, 'AGGREGATE');
  if (!grant) {
    await recordPortalAccess({ userId: actor.userId, organizationId: actor.organization.id, kind: 'DENIED', dataset, request });
    return fail(403, 'NO_GRANT', 'এই ডেটা দেখার অনুমোদন নেই।');
  }
  const views = await countRecentAccess(actor.userId, 'VIEW', 3600_000);
  if (isRateLimited('VIEW', views)) return fail(429, 'RATE_LIMITED', 'অনেক বেশি অনুরোধ। কিছুক্ষণ পর চেষ্টা করুন।');
  return { ok: true as const, q, grantId: grant.id };
}

function groupRows<T>(rows: T[], dims: string[], keyOf: (r: T, d: string) => string, countOf: (r: T) => number) {
  const m = new Map<string, { key: Record<string, string>; count: number; items: T[] }>();
  for (const r of rows) {
    const key: Record<string, string> = {};
    for (const d of dims) key[d] = keyOf(r, d);
    const id = JSON.stringify(key);
    const e = m.get(id) ?? { key, count: 0, items: [] };
    e.count += countOf(r);
    e.items.push(r);
    m.set(id, e);
  }
  return [...m.entries()].map(([id, v]) => ({ id, ...v }));
}

export async function medicineUsage(actor: PortalActor, request: Request, raw: Record<string, string | undefined>): Promise<{ ok: true; value: UsageResult } | DataFail> {
  if (actor.organization.type !== 'MEDICINE_COMPANY' || !actor.organization.catalogCompanyId) return fail(403, 'WRONG_ORG_TYPE', 'Not available');
  const pre = await prelude(actor, 'MEDICINE_USAGE', request, raw, ['month', 'brand', 'upazila', 'species']);
  if (!pre.ok) return pre;
  const { q } = pre;
  const prisma = getPrisma();
  const brands = await prisma.catalogMedicine.findMany({ where: { companyId: actor.organization.catalogCompanyId }, select: { id: true, brandName: true } });
  const names = new Map(brands.map((b) => [b.id, b.brandName]));
  const rows = await prisma.aggMedicineUsage.findMany({
    where: { brandId: { in: [...names.keys()] }, periodMonth: { gte: q.from, lte: q.to } },
  });
  const dims = q.groupBy;
  const groups = groupRows(
    rows,
    dims,
    (r, d) => (d === 'month' ? r.periodMonth : d === 'brand' ? (names.get(r.brandId) ?? r.brandId) : d === 'upazila' ? r.upazilaKey : r.speciesGroup),
    (r) => r.prescriptionCount,
  );
  const cells: Cell<string>[] = groups.map((g) => ({ key: g.id, count: g.count }));
  const shown = applyMinCell(cells);
  const out: UsageResult = {
    dimensions: dims,
    minCell: MIN_CELL,
    rows: shown.map((s) => ({ key: groups.find((g) => g.id === s.key)?.key ?? {}, count: s.count, suppressed: s.suppressed })),
    total: safeTotal(cells),
  };
  await recordPortalAccess({ userId: actor.userId, organizationId: actor.organization.id, kind: 'VIEW', dataset: 'MEDICINE_USAGE', filters: { from: q.from, to: q.to, groupBy: dims }, rowCount: out.rows.length, grantId: pre.grantId, request });
  return { ok: true, value: out };
}

export async function semenUsage(actor: PortalActor, request: Request, raw: Record<string, string | undefined>): Promise<{ ok: true; value: UsageResult } | DataFail> {
  if (actor.organization.type !== 'SEMEN_COMPANY' || !actor.organization.semenProviderId) return fail(403, 'WRONG_ORG_TYPE', 'Not available');
  const pre = await prelude(actor, 'SEMEN_USAGE', request, raw, ['month', 'bull', 'upazila', 'breed']);
  if (!pre.ok) return pre;
  const { q } = pre;
  const prisma = getPrisma();
  const bulls = await prisma.semenBull.findMany({ where: { semenProviderId: actor.organization.semenProviderId, status: 'APPROVED' }, select: { id: true, code: true } });
  const codes = new Map(bulls.map((b) => [b.id, b.code]));
  const rows = await prisma.aggSemenUsage.findMany({
    where: { providerId: actor.organization.semenProviderId, periodMonth: { gte: q.from, lte: q.to }, verifiedServiceCount: { gt: 0 } },
  });
  const dims = q.groupBy;
  const groups = groupRows(
    rows,
    dims,
    (r, d) => (d === 'month' ? r.periodMonth : d === 'bull' ? (codes.get(r.bullId) ?? 'unlisted') : d === 'upazila' ? r.upazilaKey : r.breedKey),
    (r) => r.verifiedServiceCount,
  );
  const cells: Cell<string>[] = groups.map((g) => ({ key: g.id, count: g.count }));
  const shown = applyMinCell(cells);
  const out: UsageResult = {
    dimensions: dims,
    minCell: MIN_CELL,
    rows: shown.map((s) => {
      const g = groups.find((x) => x.id === s.key);
      const sum = (f: (r: (typeof rows)[number]) => number) => (g ? g.items.reduce((a, r) => a + f(r), 0) : 0);
      const visible = !s.suppressed;
      return {
        key: g?.key ?? {},
        count: s.count,
        suppressed: s.suppressed,
        extra: {
          confirmed: visible ? sum((r) => r.confirmedPregnancyCount) : null,
          notPregnant: visible ? sum((r) => r.notPregnantCount) : null,
          unknown: visible ? sum((r) => r.unknownResultCount) : null,
        },
      };
    }),
    total: safeTotal(cells),
  };
  await recordPortalAccess({ userId: actor.userId, organizationId: actor.organization.id, kind: 'VIEW', dataset: 'SEMEN_USAGE', filters: { from: q.from, to: q.to, groupBy: dims }, rowCount: out.rows.length, grantId: pre.grantId, request });
  return { ok: true, value: out };
}
