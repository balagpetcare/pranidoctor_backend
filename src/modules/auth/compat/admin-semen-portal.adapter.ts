/**
 * Super-admin HTTP surface for the semen company portal (`/api/admin/semen-portal/**`).
 *
 * Admin routes are gated on ADMIN/SUPER_ADMIN only. Every mutating handler takes a `reason` and writes an
 * `AdminAuditEvent`. The actions that can destroy or resurrect stock, or cut a field technician off, additionally
 * require **step-up**: the admin re-enters their own password and sends the returned token in `x-admin-step-up`.
 * Password re-entry is the factor because the admin auth stack has no OTP primitive — see `admin-stepup.service.ts`.
 */
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireAdminStepUp } from '../../portal/admin-stepup.service.js';
import type { AdminActor, SvcFail } from '../../portal/organization.service.js';
import {
  adminAggregates,
  adminAlerts,
  adminAuditTrail,
  adminForceEndLink,
  adminLedger,
  adminLinks,
  adminLiveUsage,
  adminOverview,
  adminPendingQueue,
  adminStock,
  updateConfig,
} from '../../portal/semen-admin-portal.service.js';
import { adminBullDossier, adminCreateBull, adminReassignBullProvider, adminRemoveBull, adminSaveBullDossier, adminUpdateBull, decideBull, listSemenCompanies } from '../../portal/semen-admin.service.js';
import { reviewChange, listChangeQueue } from '../../portal/semen-changes.service.js';
import { adminCorrectStock } from '../../portal/semen-company-stock.service.js';
import { listMembers } from '../../portal/semen-members.service.js';
import { providerDetail, providerOverview } from '../../portal/semen-provider-overview.service.js';
import { scopedSemenAdmin, type SemenFail } from '../../portal/semen-scope.js';
import {
  BULL_REGISTER_FILTERS,
  bullControl,
  bullControlList,
  bullFormOptions,
  bullRegister,
  type BullRegisterFilter,
} from '../../portal/semen-bull-control.service.js';

interface Ctx { params?: Promise<Record<string, string>> | Record<string, string> }

const body = async (r: Request): Promise<unknown> => r.json().catch(() => null);
const err = (f: SvcFail | SemenFail): Response => jsonError(f.code, f.message, f.status);
const ok = <T>(v: T, status = 200): Response => jsonOk(v, { status });

async function param(ctx: Ctx | undefined, key: string): Promise<string> {
  const resolved = await ctx?.params;
  return resolved?.[key] ?? '';
}

async function guard(request: Request): Promise<{ ok: true; actor: AdminActor } | { ok: false; response: Response }> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a;
  if (a.actor.role !== 'ADMIN' && a.actor.role !== 'SUPER_ADMIN') {
    return { ok: false, response: jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) };
  }
  return { ok: true, actor: { id: a.actor.id, role: a.actor.role } };
}

/** Guard plus password re-entry, for the handlers that move stock or cut a technician off. */
async function stepUpGuard(
  request: Request,
): Promise<{ ok: true; actor: AdminActor } | { ok: false; response: Response }> {
  const g = await guard(request);
  if (!g.ok) return g;
  const stepUp = await requireAdminStepUp(request, g.actor.id);
  if (stepUp) return { ok: false, response: stepUp };
  return g;
}

const qp = (request: Request): URLSearchParams => new URL(request.url).searchParams;
const pageOf = (request: Request): number => Math.max(1, Number(qp(request).get('page')) || 1);

export async function handleAdminSemenCompanies(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  return ok(await listSemenCompanies());
}

/** Every provider with its bulls, straws, listings and technicians. */
export async function handleAdminSemenProviders(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  return ok(await providerOverview());
}

export async function handleAdminSemenProviderDetail(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await providerDetail(await param(ctx, 'providerId'));
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenOverview(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await adminOverview(await param(ctx, 'organizationId'));
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenConfig(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await updateConfig(g.actor, await param(ctx, 'organizationId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenMembers(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const scope = await scopedSemenAdmin(await param(ctx, 'organizationId'), g.actor.id);
  if (!scope.ok) return err(scope);
  const r = await listMembers(scope.scope);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenStockView(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await adminStock(await param(ctx, 'organizationId'));
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenLedger(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const batchId = qp(request).get('batchId');
  const r = await adminLedger(await param(ctx, 'organizationId'), {
    ...(batchId ? { batchId } : {}),
    page: pageOf(request),
  });
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenStockCorrection(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await stepUpGuard(request);
  if (!g.ok) return g.response;
  const organizationId = await param(ctx, 'organizationId');
  const scope = await scopedSemenAdmin(organizationId, g.actor.id);
  if (!scope.ok) return err(scope);
  const r = await adminCorrectStock(scope.scope, g.actor, await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenLinks(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const statusRaw = qp(request).get('status');
  const status = statusRaw === 'INVITED' || statusRaw === 'ACTIVE' || statusRaw === 'ENDED' ? statusRaw : undefined;
  const r = await adminLinks(await param(ctx, 'organizationId'), { ...(status ? { status } : {}) });
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenForceEndLink(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await stepUpGuard(request);
  if (!g.ok) return g.response;
  const r = await adminForceEndLink(g.actor, await param(ctx, 'linkId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenUsage(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const from = qp(request).get('from');
  const to = qp(request).get('to');
  const r = await adminLiveUsage(await param(ctx, 'organizationId'), {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  });
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenAggregates(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const month = qp(request).get('month');
  const r = await adminAggregates(await param(ctx, 'organizationId'), { ...(month ? { month } : {}) });
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenAlerts(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const stateRaw = qp(request).get('state');
  const state = stateRaw === 'OPEN' || stateRaw === 'ACKNOWLEDGED' || stateRaw === 'RESOLVED' ? stateRaw : undefined;
  const r = await adminAlerts(await param(ctx, 'organizationId'), { ...(state ? { state } : {}) });
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenAudit(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const page = await adminAuditTrail(await param(ctx, 'organizationId'), pageOf(request));
  return ok(page.value);
}

/** The review queue the admin actually works through: pending edits first, then unverified creates. */
export async function handleAdminSemenQueue(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const organizationId = qp(request).get('organizationId') ?? undefined;
  const changes = await listChangeQueue({ ...(organizationId ? { organizationId } : {}) });
  const created = await adminPendingQueue(organizationId);
  return ok({ changes: changes.value, created: created.ok ? created.value : { bulls: [], batches: [] } });
}

export async function handleAdminSemenChangeReview(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await reviewChange(g.actor, await param(ctx, 'changeId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenBullDecision(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await decideBull(g.actor, await param(ctx, 'bullId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

// ── the same per-bull control row the company sees, from the admin plane ─────────────────────────────────

/**
 * The admin's copy of the per-bull control view. The scope is resolved from the organisation id in the URL,
 * which is an explicit admin target behind an ADMIN-guarded route — the company version takes the organisation
 * from the session instead. Same service, same numbers.
 */
export async function handleAdminSemenBullControlList(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const resolved = await scopedSemenAdmin(await param(ctx, 'organizationId'), g.actor.id);
  if (!resolved.ok) return err(resolved);
  const q = qp(request);
  const stateRaw = q.get('state');
  const state = stateRaw === 'OK' || stateRaw === 'OUT_OF_STOCK' || stateRaw === 'EXPIRING' || stateRaw === 'EMPTY_IN_FIELD'
    ? stateRaw
    : undefined;
  const search = q.get('q');
  const r = await bullControlList(resolved.scope, { ...(search ? { q: search } : {}), ...(state ? { state } : {}) }, request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenBullControl(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const resolved = await scopedSemenAdmin(await param(ctx, 'organizationId'), g.actor.id);
  if (!resolved.ok) return err(resolved);
  const r = await bullControl(resolved.scope, await param(ctx, 'bullId'), request);
  return r.ok ? ok(r.value) : err(r);
}

// ── the cross-provider bull register ────────────────────────────────────────────────────────────────────────

/**
 * Every bull on the platform, plus the open change requests against bulls. This is the one admin surface that is
 * deliberately not scoped to an organisation: tracing a straw back to a bull is a platform question, and the actor
 * has already passed the ADMIN guard above.
 */
export async function handleAdminSemenBullRegister(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const q = qp(request);
  const filterRaw = q.get('filter');
  const filter = (BULL_REGISTER_FILTERS as readonly string[]).includes(filterRaw ?? '')
    ? (filterRaw as BullRegisterFilter)
    : undefined;
  const search = q.get('q')?.trim();
  const providerId = q.get('semenProviderId')?.trim();
  const r = await bullRegister({
    ...(search ? { q: search } : {}),
    ...(providerId ? { semenProviderId: providerId } : {}),
    ...(filter ? { filter } : {}),
  });
  return ok(r.value);
}

export async function handleAdminSemenBullOptions(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  return ok(await bullFormOptions());
}

export async function handleAdminSemenBullCreate(request: Request): Promise<Response> {  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await adminCreateBull(g.actor, await body(request), request);
  return r.ok ? ok(r.value, 201) : err(r);
}

export async function handleAdminSemenBullUpdate(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await adminUpdateBull(g.actor, await param(ctx, 'bullId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenBullDetail(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await adminBullDossier(await param(ctx, 'bullId'));
  return r.ok ? ok(r.value) : err(r);
}

/**
 * The dossier's child collections — media, progeny, the record book — as one document.
 *
 * A separate route from the scalar PATCH because the two are different writes: a scalar correction is a field
 * change an audit row can name one by one, while this one replaces three collections in a single transaction.
 */
export async function handleAdminSemenBullDossierSave(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await adminSaveBullDossier(g.actor, await param(ctx, 'bullId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleAdminSemenBullRemove(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await adminRemoveBull(g.actor, await param(ctx, 'bullId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

/** Moving a bull to another provider. Step-up guarded like a stock correction: it changes who a bull belongs to. */
export async function handleAdminSemenBullReassignProvider(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await stepUpGuard(request);
  if (!g.ok) return g.response;
  const r = await adminReassignBullProvider(g.actor, await param(ctx, 'bullId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}
