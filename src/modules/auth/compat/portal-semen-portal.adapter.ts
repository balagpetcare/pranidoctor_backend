/**
 * Company portal HTTP surface for the semen company (`/api/portal/semen/**`).
 *
 * Every handler here is the same three lines in a different order: resolve the actor + permission + module
 * switch, turn the actor into a `SemenScope`, call the service. Nothing in this file builds a query, and no
 * organisation id is ever read from the request — that is why the routes can stay this thin.
 */
import type { OrganizationModule, SemenBatchStatus, SemenBullStatus, SemenChangeRequestStatus } from '../../../generated/prisma/index.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getUploadedFileBytes } from '../../../legacy/web/lib/storage/upload-download.js';
import { requireFreshStepUp, requireSemenActor } from '../../portal/portal-guard.js';
import type { PortalPermission } from '../../portal/portal-permissions.js';
import { acknowledgeAlert, listAlerts } from '../../portal/semen-alerts.service.js';
import {
  listBullBreeds,
  resolveBullMediaFile,
  saveBullDossier,
  uploadBullMedia,
} from '../../portal/semen-bull-dossier.service.js';
import {
  correctPendingBatch,
  getBatch,
  listBatches,
  productionSummary,
  proposeBatchUpdate,
} from '../../portal/semen-batches.service.js';
import {
  correctPendingBull,
  getBull,
  listBulls,
  proposeBullUpdate,
  submitBullForVerification,
} from '../../portal/semen-bulls.service.js';
import { listMyChanges } from '../../portal/semen-changes.service.js';
import { bullControl, bullControlList } from '../../portal/semen-bull-control.service.js';
import {
  correctStock,
  listLedger,
  listStock,
  recordProduction,
  writeOffStock,
} from '../../portal/semen-company-stock.service.js';
import { semenDashboard, submitSemenBatch, submitSemenBull } from '../../portal/semen-company.service.js';
import {
  inviteMember,
  listMembers,
  resendInviteAsOwner,
  revokeInviteAsOwner,
  revokeMemberSessions,
  sendResetLinkAsOwner,
  setMemberActive,
  updateMember,
} from '../../portal/semen-members.service.js';
import { enforceSemenRateLimit } from '../../portal/semen-rate-limit.js';
import { scopedSemen, type SemenFail, type SemenScope } from '../../portal/semen-scope.js';
import { setTemplateBull } from '../../portal/semen-template-bull.service.js';
import {
  cancelIssue,
  createIssue,
  endLink,
  getIssue,
  inviteTechnician,
  listIssues,
  type IssueRow,
} from '../../portal/semen-technicians.service.js';
import {
  listTechnicianConsole,
  listTechnicianRequests,
  requestTechnicianDeletion,
  requestTechnicianSuspension,
  respondToApplication,
  returnStockToCompany,
  technicianDetail,
  technicianHoldingsExport,
  technicianHoldingsMatrix,
  technicianSummary,
  updateTechnicianLink,
  withdrawTechnicianRequest,
  TECHNICIAN_STATUS_FILTERS,
} from '../../portal/semen-technician-console.service.js';
import { aggregateUsage, liveUsage } from '../../portal/semen-usage.service.js';

interface Ctx { params?: Promise<Record<string, string>> | Record<string, string> }

const body = async (r: Request): Promise<unknown> => r.json().catch(() => null);
const err = (f: SemenFail): Response => jsonError(f.code, f.message, f.status);
const ok = <T>(v: T, status = 200): Response => jsonOk(v, { status });

async function param(ctx: Ctx | undefined, key: string): Promise<string> {
  const resolved = await ctx?.params;
  return resolved?.[key] ?? '';
}

/** Shared preamble: permission, rate budget, module switch, then the tenant scope derived from the session alone. */
async function withScope(
  request: Request,
  permission: PortalPermission,
  module: OrganizationModule,
  run: (scope: SemenScope, request: Request) => Promise<Response>,
): Promise<Response> {
  const g = await requireSemenActor(request, permission, module);
  if (!g.ok) return g.response;
  const limited = await enforceSemenRateLimit(g.actor, request);
  if (limited) return limited;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  return run(scope.scope, request);
}

/** Same, plus a fresh email OTP for actions that destroy or resurrect stock and for link management. */
async function withStepUp(
  request: Request,
  permission: PortalPermission,
  module: OrganizationModule,
  run: (scope: SemenScope) => Promise<Response>,
): Promise<Response> {
  const g = await requireSemenActor(request, permission, module);
  if (!g.ok) return g.response;
  const stepUp = requireFreshStepUp(g.session);
  if (stepUp) return stepUp;
  const limited = await enforceSemenRateLimit(g.actor, request);
  if (limited) return limited;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  return run(scope.scope);
}

const qp = (request: Request): URLSearchParams => new URL(request.url).searchParams;
const pageOf = (request: Request): number => Math.max(1, Number(qp(request).get('page')) || 1);
const intParam = (request: Request, key: string): number | undefined => {
  const raw = qp(request).get(key);
  if (raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
};
/** A query value that is only accepted when it is one of the enum values the service actually understands. */
const pick = <T extends string>(q: URLSearchParams, key: string, allowed: readonly T[]): T | undefined => {
  const raw = q.get(key);
  return raw && (allowed as readonly string[]).includes(raw) ? (raw as T) : undefined;
};
const HOLDING_STATES = ['OK', 'OUT_OF_STOCK', 'EXPIRING', 'EMPTY_IN_FIELD'] as const;

/** The bull-matrix filter set, shared by the page read and the CSV export so the two cannot diverge. */
function holdingFilters(q: URLSearchParams): { bullId?: string; batchId?: string; district?: string; state?: string } {
  const state = pick(q, 'state', HOLDING_STATES);
  return {
    ...(q.get('bullId') ? { bullId: q.get('bullId') as string } : {}),
    ...(q.get('batchId') ? { batchId: q.get('batchId') as string } : {}),
    ...(q.get('district') ? { district: q.get('district') as string } : {}),
    ...(state ? { state } : {}),
  };
}

const BULL_STATUSES: readonly SemenBullStatus[] = ['DRAFT', 'PENDING_VERIFICATION', 'APPROVED', 'REJECTED', 'RETIRED', 'NTRC_RECORD'];
const BATCH_STATUSES: readonly SemenBatchStatus[] = ['PENDING_VERIFICATION', 'APPROVED', 'REJECTED', 'EXPIRED', 'WITHDRAWN'];
const CHANGE_STATUSES: readonly SemenChangeRequestStatus[] = ['PENDING', 'APPROVED', 'REJECTED'];

// ── dashboard / profile / catalogue ──────────────────────────────────────────────────────────────────────

export function handleSemenDashboard(request: Request): Promise<Response> {
  return withScope(request, 'dashboard.view', 'BULLS', (scope) => semenDashboard(scope, request).then((r) => (r.ok ? ok(r.value) : err(r))));
}

// `/profile` and `/catalog` keep their pre-existing handlers in `portal-semen-company.adapter.ts`; they call the
// same service functions and are already routed, so the new surface only adds what did not exist.

// ── bulls ────────────────────────────────────────────────────────────────────────────────────────────────

export function handleSemenBullList(request: Request): Promise<Response> {
  return withScope(request, 'semen.bulls.view', 'BULLS', async (scope) => {
    const statusRaw = qp(request).get('status');
    const status = statusRaw && (BULL_STATUSES as readonly string[]).includes(statusRaw) ? (statusRaw as SemenBullStatus) : undefined;
    const search = qp(request).get('q');
    const r = await listBulls(scope, {
      ...(status ? { status } : {}),
      ...(search ? { search } : {}),
      page: pageOf(request),
    });
    return r.ok ? ok(r.value) : err(r);
  });
}

export async function handleSemenBullSubmit(request: Request): Promise<Response> {
  const g = await requireSemenActor(request, 'semen.bulls.edit', 'BULLS');
  if (!g.ok) return g.response;
  // `?draft=1` saves the dossier without queueing it: the editor's first save on a half-filled bull.
  const asDraft = qp(request).get('draft') === '1';
  const r = await submitSemenBull(g.actor, await body(request), request, { asDraft });
  return r.ok ? ok(r.value, 201) : err(r);
}

export function handleSemenBullGet(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.bulls.view', 'BULLS', async (scope) => {
    const r = await getBull(scope, await param(ctx, 'bullId'), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

/**
 * One endpoint, two behaviours, decided by the record's state: a bull that is still a draft or pending is
 * corrected in place, an approved bull produces a change request. The client does not choose — the state does.
 */
export function handleSemenBullUpdate(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.bulls.edit', 'BULLS', async (scope) => {
    const bullId = await param(ctx, 'bullId');
    const payload = await body(request);
    const bull = await getBull(scope, bullId);
    if (!bull.ok) return err(bull);
    const r = bull.value.bull.editable
      ? await correctPendingBull(scope, bullId, payload, request)
      : await proposeBullUpdate(scope, bullId, payload, request);
    return r.ok ? ok(r.value) : err(r);
  });
}

/** DRAFT (or a rejected bull being fixed) → the council's verification queue. */
export function handleSemenBullSubmitForVerification(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.bulls.edit', 'BULLS', async (scope) => {
    const r = await submitBullForVerification(scope, await param(ctx, 'bullId'), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

/** The media, progeny and timeline collections, saved as one document. */
export function handleSemenBullDossierSave(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.bulls.edit', 'BULLS', async (scope) => {
    const r = await saveBullDossier(scope, await param(ctx, 'bullId'), await body(request), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenBullDossierGet(request: Request, ctx?: Ctx): Promise<Response> {  return withScope(request, 'semen.bulls.view', 'BULLS', async (scope) => {
    const r = await getBull(scope, await param(ctx, 'bullId'), request);
    return r.ok ? ok({ media: r.value.media, progeny: r.value.progeny, events: r.value.events }) : err(r);
  });
}

/** Multipart upload for a bull photo, clip or certificate scan. */
export async function handleSemenBullMediaUpload(request: Request): Promise<Response> {
  const g = await requireSemenActor(request, 'semen.bulls.edit', 'BULLS');
  if (!g.ok) return g.response;
  const limited = await enforceSemenRateLimit(g.actor, request);
  if (limited) return limited;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const form = await request.formData().catch(() => null);
  if (!form) return jsonError('INVALID_BODY', 'multipart/form-data required', 400);
  const r = await uploadBullMedia(scope.scope, form);
  return r.ok ? ok(r.value, 201) : err(r);
}

/** Streams one attached file back to its own company for preview. A foreign file id is a 404. */
export function handleSemenBullMediaGet(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.bulls.view', 'BULLS', async (scope) => {
    const fileId = await param(ctx, 'fileId');
    const resolved = await resolveBullMediaFile(scope, fileId);
    if (!resolved.ok) return err(resolved);
    const bytes = await getUploadedFileBytes(fileId);
    if (bytes === 'NOT_FOUND' || bytes === 'NOT_CONFIGURED' || bytes === 'READ_FAILED') {
      return jsonError('NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।', 404);
    }
    return new Response(new Uint8Array(bytes.body), {
      status: 200,
      headers: {
        'content-type': bytes.contentType,
        'content-length': String(bytes.body.length),
        'cache-control': 'private, max-age=300',
        'content-disposition': `inline; filename="${resolved.originalName.replace(/["\\]/g, '_')}"`,
      },
    });
  });
}

export function handleSemenBullBreeds(request: Request): Promise<Response> {
  return withScope(request, 'semen.bulls.view', 'BULLS', async (scope) => {
    const r = await listBullBreeds(scope);
    return r.ok ? ok(r.value) : err(r);
  });
}

// ── batches & production ─────────────────────────────────────────────────────────────────────────────────

export function handleSemenBatchList(request: Request): Promise<Response> {
  return withScope(request, 'semen.batches.manage', 'BATCHES', async (scope) => {
    const statusRaw = qp(request).get('status');
    const status = statusRaw && (BATCH_STATUSES as readonly string[]).includes(statusRaw) ? (statusRaw as SemenBatchStatus) : undefined;
    const bullId = qp(request).get('bullId');
    const r = await listBatches(scope, {
      ...(status ? { status } : {}),
      ...(bullId ? { bullId } : {}),
      page: pageOf(request),
    });
    return r.ok ? ok(r.value) : err(r);
  });
}

export async function handleSemenBatchSubmit(request: Request): Promise<Response> {
  const g = await requireSemenActor(request, 'semen.batches.manage', 'BATCHES');
  if (!g.ok) return g.response;
  const r = await submitSemenBatch(g.actor, await body(request), request);
  return r.ok ? ok(r.value, 201) : err(r);
}

export function handleSemenBatchGet(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.batches.manage', 'BATCHES', async (scope) => {
    const r = await getBatch(scope, await param(ctx, 'batchId'), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenBatchUpdate(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.batches.manage', 'BATCHES', async (scope) => {
    const batchId = await param(ctx, 'batchId');
    const payload = await body(request);
    const batch = await getBatch(scope, batchId);
    if (!batch.ok) return err(batch);
    const r =
      batch.value.status === 'PENDING_VERIFICATION'
        ? await correctPendingBatch(scope, batchId, payload, request)
        : await proposeBatchUpdate(scope, batchId, payload, request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenProduction(request: Request): Promise<Response> {
  return withScope(request, 'semen.batches.manage', 'BATCHES', async (scope) => {
    const r = await productionSummary(scope, intParam(request, 'months') ?? 6);
    return r.ok ? ok(r.value) : err(r);
  });
}

// ── central stock ────────────────────────────────────────────────────────────────────────────────────────

export function handleSemenStock(request: Request): Promise<Response> {
  return withScope(request, 'semen.stock.view', 'CENTRAL_STOCK', async (scope) => {
    const r = await listStock(scope);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenStockLedger(request: Request): Promise<Response> {
  return withScope(request, 'semen.stock.view', 'CENTRAL_STOCK', async (scope) => {
    const batchId = qp(request).get('batchId');
    const r = await listLedger(scope, { ...(batchId ? { batchId } : {}), page: pageOf(request) });
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenStockProduce(request: Request): Promise<Response> {
  return withScope(request, 'semen.stock.manage', 'CENTRAL_STOCK', async (scope) => {
    const r = await recordProduction(scope, await body(request), request);
    return r.ok ? ok(r.value, 201) : err(r);
  });
}

export function handleSemenStockCorrection(request: Request): Promise<Response> {
  return withStepUp(request, 'semen.stock.manage', 'CENTRAL_STOCK', async (scope) => {
    const r = await correctStock(scope, await body(request), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenStockWriteOff(request: Request): Promise<Response> {
  return withStepUp(request, 'semen.stock.manage', 'CENTRAL_STOCK', async (scope) => {
    const r = await writeOffStock(scope, await body(request), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

// ── technicians & issue ──────────────────────────────────────────────────────────────────────────────────

export function handleSemenTechnicianList(request: Request): Promise<Response> {
  return withScope(request, 'semen.technicians.view', 'TECHNICIANS', async (scope) => {
    const q = qp(request);
    const status = pick(q, 'status', TECHNICIAN_STATUS_FILTERS);
    const stock = pick(q, 'stock', ['OK', 'LOW', 'EMPTY'] as const);
    const activity = pick(q, 'activity', ['TODAY', '7D', '30D', 'IDLE_14D'] as const);
    const r = await listTechnicianConsole(
      scope,
      {
        ...(status ? { status } : {}),
        ...(q.get('q') ? { q: q.get('q') as string } : {}),
        ...(q.get('district') ? { district: q.get('district') as string } : {}),
        ...(q.get('upazila') ? { upazila: q.get('upazila') as string } : {}),
        ...(stock ? { stock } : {}),
        ...(activity ? { activity } : {}),
        ...(q.get('bullId') ? { bullId: q.get('bullId') as string } : {}),
        ...(q.get('hasOpenIssue') === 'true' ? { hasOpenIssue: true } : {}),
        page: pageOf(request),
        ...(intParam(request, 'pageSize') ? { pageSize: intParam(request, 'pageSize') as number } : {}),
      },
      request,
    );
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenTechnicianSummary(request: Request): Promise<Response> {
  return withScope(request, 'semen.technicians.view', 'TECHNICIANS', async (scope) => {
    const r = await technicianSummary(scope, request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenTechnicianGet(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.technicians.view', 'TECHNICIANS', async (scope) => {
    const r = await technicianDetail(scope, await param(ctx, 'linkId'), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenTechnicianUpdate(request: Request, ctx?: Ctx): Promise<Response> {
  return withStepUp(request, 'semen.technicians.manage', 'TECHNICIANS', async (scope) => {
    const r = await updateTechnicianLink(scope, await param(ctx, 'linkId'), await body(request), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenTechnicianSuspensionRequest(request: Request, ctx?: Ctx): Promise<Response> {
  return withStepUp(request, 'semen.technicians.manage', 'TECHNICIANS', async (scope) => {
    const r = await requestTechnicianSuspension(scope, await param(ctx, 'linkId'), await body(request), request);
    return r.ok ? ok(r.value, 201) : err(r);
  });
}

export function handleSemenTechnicianDeletionRequest(request: Request, ctx?: Ctx): Promise<Response> {
  return withStepUp(request, 'semen.technicians.manage', 'TECHNICIANS', async (scope) => {
    const r = await requestTechnicianDeletion(scope, await param(ctx, 'linkId'), await body(request), request);
    return r.ok ? ok(r.value, 201) : err(r);
  });
}

export function handleSemenTechnicianApplication(request: Request, ctx?: Ctx): Promise<Response> {
  return withStepUp(request, 'semen.technicians.manage', 'TECHNICIANS', async (scope) => {
    const r = await respondToApplication(scope, await param(ctx, 'linkId'), await body(request), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenTechnicianRequests(request: Request): Promise<Response> {
  return withScope(request, 'semen.technicians.view', 'TECHNICIANS', async (scope) => {
    const linkId = qp(request).get('linkId');
    const r = await listTechnicianRequests(scope, { ...(linkId ? { linkId } : {}) });
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenTechnicianRequestWithdraw(request: Request, ctx?: Ctx): Promise<Response> {
  return withStepUp(request, 'semen.technicians.manage', 'TECHNICIANS', async (scope) => {
    const r = await withdrawTechnicianRequest(scope, await param(ctx, 'requestId'), await body(request), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenHoldingsMatrix(request: Request): Promise<Response> {
  return withScope(request, 'semen.stock.view', 'TECHNICIANS', async (scope) => {
    const q = qp(request);
    const r = await technicianHoldingsMatrix(
      scope,
      { ...holdingFilters(q), page: pageOf(request), ...(intParam(request, 'pageSize') ? { pageSize: intParam(request, 'pageSize') as number } : {}) },
      request,
    );
    return r.ok ? ok(r.value) : err(r);
  });
}

/** CSV for the bull matrix. Gated on `usage.export`, which is a step-up permission on its own. */
export function handleSemenHoldingsExport(request: Request): Promise<Response> {
  return withStepUp(request, 'usage.export', 'TECHNICIANS', async (scope) => {
    const r = await technicianHoldingsExport(scope, holdingFilters(qp(request)), request);
    if (!r.ok) return err(r);
    return new Response(r.value.csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="technician-holdings-${new Date().toISOString().slice(0, 10)}.csv"`,
        'x-row-count': String(r.value.rows),
      },
    });
  });
}

// ── per-bull control view ────────────────────────────────────────────────────────────────────────────────

/**
 * One bull: identity, its listings with price and approval state, central stock, field holdings and 30-day
 * usage in a single read. `bulls/control` is the register, `bulls/[bullId]/control` is one row of it.
 */
export function handleSemenBullControlList(request: Request): Promise<Response> {
  return withScope(request, 'semen.stock.view', 'BULLS', async (scope) => {
    const q = qp(request);
    const state = pick(q, 'state', HOLDING_STATES);
    const search = q.get('q');
    const r = await bullControlList(scope, { ...(search ? { q: search } : {}), ...(state ? { state } : {}) }, request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenBullControl(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.stock.view', 'BULLS', async (scope) => {
    const r = await bullControl(scope, await param(ctx, 'bullId'), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

/**
 * Points a listing at one of the company's bulls. Not a step-up action: it moves no stock and no money, and the
 * service refuses a bull from another provider.
 */
export function handleSemenTemplateBullSet(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.bulls.edit', 'BULLS', async (scope) => {
    const r = await setTemplateBull(scope, await param(ctx, 'templateId'), await body(request), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenTechnicianReturnStock(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.dispatch', 'TECHNICIANS', async (scope) => {
    const r = await returnStockToCompany(scope, await param(ctx, 'linkId'), await body(request), request);
    return r.ok ? ok(r.value, 201) : err(r);
  });
}

export async function handleSemenTechnicianInvite(request: Request): Promise<Response> {
  const g = await requireSemenActor(request, 'semen.technicians.manage', 'TECHNICIANS');
  if (!g.ok) return g.response;
  const stepUp = requireFreshStepUp(g.session);
  if (stepUp) return stepUp;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await inviteTechnician(scope.scope, await body(request), request);
  return r.ok ? ok(r.value, 201) : err(r);
}

export async function handleSemenTechnicianEndLink(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await requireSemenActor(request, 'semen.technicians.manage', 'TECHNICIANS');
  if (!g.ok) return g.response;
  const stepUp = requireFreshStepUp(g.session);
  if (stepUp) return stepUp;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await endLink(scope.scope, await param(ctx, 'linkId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

export function handleSemenIssueList(request: Request): Promise<Response> {
  return withScope(request, 'semen.stock.view', 'TECHNICIANS', async (scope) => {
    const statusRaw = qp(request).get('status');
    const status = statusRaw && ['IN_TRANSIT', 'CONFIRMED', 'DISPUTED', 'CANCELLED'].includes(statusRaw)
      ? (statusRaw as IssueRow['status'])
      : undefined;
    const linkId = qp(request).get('linkId');
    const r = await listIssues(scope, { ...(status ? { status } : {}), ...(linkId ? { linkId } : {}) });
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenIssueGet(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.stock.view', 'TECHNICIANS', async (scope) => {
    const r = await getIssue(scope, await param(ctx, 'issueId'));
    return r.ok ? ok(r.value) : err(r);
  });
}

export async function handleSemenIssueCreate(request: Request): Promise<Response> {
  const g = await requireSemenActor(request, 'semen.dispatch', 'TECHNICIANS');
  if (!g.ok) return g.response;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await createIssue(scope.scope, await body(request), request);
  return r.ok ? ok(r.value, 201) : err(r);
}

export async function handleSemenIssueCancel(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await requireSemenActor(request, 'semen.dispatch', 'TECHNICIANS');
  if (!g.ok) return g.response;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await cancelIssue(scope.scope, await param(ctx, 'issueId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

// ── usage ────────────────────────────────────────────────────────────────────────────────────────────────

export function handleSemenUsageLive(request: Request): Promise<Response> {
  return withScope(request, 'semen.usage.view', 'LIVE_USAGE', async (scope) => {
    const from = qp(request).get('from');
    const to = qp(request).get('to');
    const r = await liveUsage(scope, { ...(from ? { from } : {}), ...(to ? { to } : {}) }, request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenUsageAggregate(request: Request): Promise<Response> {
  return withScope(request, 'semen.usage.view', 'LIVE_USAGE', async (scope) => {
    const month = qp(request).get('month');
    const r = await aggregateUsage(scope, { ...(month ? { month } : {}) }, request);
    return r.ok ? ok(r.value) : err(r);
  });
}

// ── members ──────────────────────────────────────────────────────────────────────────────────────────────

export function handleSemenMembers(request: Request): Promise<Response> {
  return withScope(request, 'dashboard.view', 'BULLS', async (scope) => {
    const r = await listMembers(scope);
    return r.ok ? ok(r.value) : err(r);
  });
}

export async function handleSemenMemberInvite(request: Request): Promise<Response> {
  const g = await requireSemenActor(request, 'members.manage');
  if (!g.ok) return g.response;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await inviteMember(scope.scope, await body(request), request);
  return r.ok ? ok(r.value, 201) : err(r);
}

export async function handleSemenMemberUpdate(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await requireSemenActor(request, 'members.manage');
  if (!g.ok) return g.response;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await updateMember(scope.scope, await param(ctx, 'memberId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleSemenMemberDeactivate(request: Request, ctx?: Ctx): Promise<Response> {
  return memberActive(request, ctx, false);
}

export async function handleSemenMemberActivate(request: Request, ctx?: Ctx): Promise<Response> {
  return memberActive(request, ctx, true);
}

async function memberActive(request: Request, ctx: Ctx | undefined, active: boolean): Promise<Response> {
  const g = await requireSemenActor(request, 'members.manage');
  if (!g.ok) return g.response;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const payload = (await body(request)) as { reason?: unknown } | null;
  const reason = typeof payload?.reason === 'string' ? payload.reason.trim().slice(0, 300) : null;
  const r = await setMemberActive(scope.scope, await param(ctx, 'memberId'), active, reason, request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleSemenMemberRevokeSessions(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await requireSemenActor(request, 'members.manage');
  if (!g.ok) return g.response;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await revokeMemberSessions(scope.scope, await param(ctx, 'memberId'), request);
  return r.ok ? ok(r.value) : err(r);
}

/** Mails a fresh invitation link and withdraws the previous one. Needs a fresh step-up: it mints a bearer link. */
export async function handleSemenInviteResend(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await requireSemenActor(request, 'members.manage');
  if (!g.ok) return g.response;
  const stepUp = requireFreshStepUp(g.session);
  if (stepUp) return stepUp;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await resendInviteAsOwner(scope.scope, await param(ctx, 'inviteId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

/** Withdraws a pending invitation so the link already delivered stops working. */
export async function handleSemenInviteRevoke(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await requireSemenActor(request, 'members.manage');
  if (!g.ok) return g.response;
  const stepUp = requireFreshStepUp(g.session);
  if (stepUp) return stepUp;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await revokeInviteAsOwner(scope.scope, await param(ctx, 'inviteId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

/** Sends one member a password-reset link. Same token rules as the public form; audited as a forced reset. */
export async function handleSemenMemberResetPassword(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await requireSemenActor(request, 'members.manage');
  if (!g.ok) return g.response;
  const stepUp = requireFreshStepUp(g.session);
  if (stepUp) return stepUp;
  const scope = scopedSemen(g.actor);
  if (!scope.ok) return err(scope);
  const r = await sendResetLinkAsOwner(scope.scope, await param(ctx, 'memberId'), await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

// ── alerts & changes ────────────────────────────────────────────────────────────────────────────────────

export function handleSemenAlerts(request: Request): Promise<Response> {
  return withScope(request, 'semen.alerts.view', 'ALERTS', async (scope) => {
    const stateRaw = qp(request).get('state');
    const state = stateRaw === 'OPEN' || stateRaw === 'ACKNOWLEDGED' || stateRaw === 'RESOLVED' ? stateRaw : undefined;
    const r = await listAlerts(scope, { ...(state ? { state } : {}), page: pageOf(request) }, request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenAlertAck(request: Request, ctx?: Ctx): Promise<Response> {
  return withScope(request, 'semen.alerts.view', 'ALERTS', async (scope) => {
    const r = await acknowledgeAlert(scope, await param(ctx, 'alertId'), request);
    return r.ok ? ok(r.value) : err(r);
  });
}

export function handleSemenChanges(request: Request): Promise<Response> {
  return withScope(request, 'semen.bulls.view', 'BULLS', async (scope) => {
    const statusRaw = qp(request).get('status');
    const status = statusRaw && (CHANGE_STATUSES as readonly string[]).includes(statusRaw)
      ? (statusRaw as SemenChangeRequestStatus)
      : undefined;
    const r = await listMyChanges(scope, { ...(status ? { status } : {}) });
    return r.ok ? ok(r.value) : err(r);
  });
}
