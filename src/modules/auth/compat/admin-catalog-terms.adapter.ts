/**
 *   GET  /api/admin/unmatched-terms?kind=&status=&q=&page=      (count-desc queue)
 *   POST /api/admin/unmatched-terms/:id                          { status, mappedToId?, note? }
 *   GET  /api/admin/disease-catalog?q=
 *   POST /api/admin/disease-catalog                              upsert by code
 */
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { resolveUnmatched, upsertDisease } from '../../portal/catalog-admin.service.js';
import type { AdminActor, SvcFail } from '../../portal/organization.service.js';

type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };

async function guard(request: Request): Promise<{ ok: true; actor: AdminActor } | { ok: false; response: Response }> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a;
  if (a.actor.role !== 'ADMIN' && a.actor.role !== 'SUPER_ADMIN') return { ok: false, response: jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) };
  return { ok: true, actor: { id: a.actor.id, role: a.actor.role } };
}
const body = async (r: Request): Promise<unknown> => r.json().catch(() => null);
const err = (f: SvcFail): Response => jsonError(f.code, f.message, f.status);

export async function handleUnmatchedList(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const u = new URL(request.url);
  const kind = u.searchParams.get('kind');
  const status = u.searchParams.get('status') ?? 'NEW';
  const q = u.searchParams.get('q')?.trim();
  const page = Math.max(1, Number(u.searchParams.get('page')) || 1);
  const where = {
    ...(kind === 'MEDICINE' || kind === 'DISEASE' ? { kind } : {}),
    status,
    ...(q ? { normalizedText: { contains: q.toLowerCase() } } : {}),
  };
  const prisma = getPrisma();
  const [items, total] = await Promise.all([
    prisma.unmatchedTerm.findMany({ where, orderBy: [{ count: 'desc' }, { lastSeenAt: 'desc' }], skip: (page - 1) * 50, take: 50 }),
    prisma.unmatchedTerm.count({ where }),
  ]);
  return jsonOk({ items, total, page, pageSize: 50 });
}

export async function handleUnmatchedResolve(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const id = (await ctx?.params)?.['id'] ?? '';
  const r = await resolveUnmatched(g.actor, id, await body(request), request);
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleDiseaseList(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const q = new URL(request.url).searchParams.get('q')?.trim();
  const items = await getPrisma().diseaseCatalog.findMany({
    where: q ? { OR: [{ nameBn: { contains: q, mode: 'insensitive' } }, { nameEn: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }] } : {},
    orderBy: { nameEn: 'asc' },
    take: 300,
  });
  return jsonOk({ items });
}

export async function handleDiseaseUpsert(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await upsertDisease(g.actor, await body(request), request);
  return r.ok ? jsonOk(r.value) : err(r);
}
