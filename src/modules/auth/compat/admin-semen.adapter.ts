/**
 *   GET  /api/admin/semen/batches?status=&providerId=&page=
 *   POST /api/admin/semen/batches                   official batch (starts APPROVED)
 *   POST /api/admin/semen/batches/:id/decision      { decision: APPROVE|REJECT|WITHDRAW, reason? }
 *   POST /api/admin/portal/aggregates/rebuild       { month?: 'YYYY-MM' }
 */
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { rebuildAllAggregates } from '../../portal/aggregate-builders.js';
import type { AdminActor, SvcFail } from '../../portal/organization.service.js';
import { recordAdminAudit } from '../../portal/portal-audit.js';
import { createOfficialBatch, decideBatch } from '../../portal/semen-admin.service.js';

type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };

async function guard(request: Request): Promise<{ ok: true; actor: AdminActor } | { ok: false; response: Response }> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a;
  if (a.actor.role !== 'ADMIN' && a.actor.role !== 'SUPER_ADMIN') return { ok: false, response: jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) };
  return { ok: true, actor: { id: a.actor.id, role: a.actor.role } };
}
const body = async (r: Request): Promise<unknown> => r.json().catch(() => null);
const err = (f: SvcFail): Response => jsonError(f.code, f.message, f.status);

export async function handleBatchList(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const u = new URL(request.url);
  const status = u.searchParams.get('status') ?? 'PENDING_VERIFICATION';
  const providerId = u.searchParams.get('providerId')?.trim();
  const page = Math.max(1, Number(u.searchParams.get('page')) || 1);
  const where = {
    ...(['PENDING_VERIFICATION', 'APPROVED', 'REJECTED', 'EXPIRED', 'WITHDRAWN'].includes(status) ? { status: status as 'APPROVED' } : {}),
    ...(providerId ? { semenProviderId: providerId } : {}),
  };
  const prisma = getPrisma();
  const [items, total] = await Promise.all([
    prisma.semenBatch.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * 50,
      take: 50,
      include: { semenProvider: { select: { id: true } }, bull: { select: { code: true, name: true } }, _count: { select: { aiServiceRecords: true } } },
    }),
    prisma.semenBatch.count({ where }),
  ]);
  return jsonOk({ items, total, page, pageSize: 50 });
}

export async function handleBatchCreate(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await createOfficialBatch(g.actor, await body(request), request);
  return r.ok ? jsonOk(r.value, { status: 201 }) : err(r);
}

export async function handleBatchDecision(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const id = (await ctx?.params)?.['id'] ?? '';
  const r = await decideBatch(g.actor, id, await body(request), request);
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleAggregatesRebuild(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const b = (await body(request)) as { month?: unknown } | null;
  const month = typeof b?.month === 'string' && /^\d{4}-\d{2}$/.test(b.month) ? b.month : undefined;
  const result = await rebuildAllAggregates(month);
  await recordAdminAudit({ actorUserId: g.actor.id, actorRole: g.actor.role, action: 'AGGREGATES_REBUILD', targetType: 'Aggregates', after: { ...result }, request });
  return jsonOk(result);
}
