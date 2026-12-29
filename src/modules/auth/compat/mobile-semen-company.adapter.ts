/**
 * Partner-app HTTP surface for company-issued semen (`/api/mobile/technician/company-*`).
 *
 * The technician side of the portal: which companies have invited them, what was issued, and confirming the count
 * of a delivery into their own shelf. Identity comes from `requireMobileAiTechnicianActor` (Bearer mobile JWT +
 * AI_TECHNICIAN role + APPROVED/PUBLISHED profile) and every service call re-derives the technician profile from
 * `userId`, so no technician id is ever read from the request. Another technician's link or issue id is therefore a
 * 404 from the service, indistinguishable from a typo.
 */
import { StockIssueStatus } from '../../../generated/prisma/index.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileAiTechnicianActor } from '../../../legacy/web/lib/mobile-ai-technician/mobile-module-guard.js';
import type { SemenFail } from '../../portal/semen-scope.js';
import {
  applyToCompany,
  confirmIssue,
  listJoinableCompanies,
  respondToLink,
  technicianCompanyStock,
  technicianDamageStraws,
  technicianEndLink,
  technicianIssues,
  technicianLinks,
  technicianLotDetail,
  technicianUseStraws,
} from '../../portal/semen-technicians.service.js';

interface Ctx { params?: Promise<Record<string, string>> | Record<string, string> }

const err = (f: SemenFail): Response => jsonError(f.code, f.message, f.status);
const ok = <T>(v: T, status = 200): Response => jsonOk(v, { status });

async function param(ctx: Ctx | undefined, key: string): Promise<string> {
  const resolved = await ctx?.params;
  return resolved?.[key] ?? '';
}

const body = async (r: Request): Promise<unknown> => r.json().catch(() => undefined);

const ISSUE_STATUSES: readonly StockIssueStatus[] = [
  StockIssueStatus.IN_TRANSIT,
  StockIssueStatus.CONFIRMED,
  StockIssueStatus.DISPUTED,
  StockIssueStatus.CANCELLED,
];

function statusFilter(request: Request): StockIssueStatus | undefined {
  const raw = new URL(request.url).searchParams.get('status');
  return ISSUE_STATUSES.find((s) => s === raw);
}

// ── invites ──────────────────────────────────────────────────────────────────────────────────────────────

export async function handleTechnicianCompanyLinks(request: Request): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const r = await technicianLinks(auth.ctx.userId);
  return r.ok ? ok(r.value) : err(r);
}

/**
 * The companies this technician can ask to join. `?q=` searches both names and the short name; each row carries
 * whatever link already exists so the app can say "applied" rather than offering a second application.
 */
export async function handleTechnicianJoinableCompanies(request: Request): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const q = new URL(request.url).searchParams.get('q') ?? undefined;
  const r = await listJoinableCompanies(auth.ctx.userId, q);
  return r.ok ? ok(r.value) : err(r);
}

/** Takes the chosen company and an optional note from the body; the technician still comes from the token. */
export async function handleTechnicianCompanyApply(request: Request): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const r = await applyToCompany(auth.ctx.userId, await body(request), request);
  return r.ok ? ok(r.value, 201) : err(r);
}

/** `{ accept: true }` joins the company; `{ accept: false }` ends the invitation for good. */
export async function handleTechnicianCompanyLinkRespond(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const linkId = await param(ctx, 'linkId');
  if (!linkId) return jsonError('VALIDATION_ERROR', 'লিংক আইডি প্রয়োজন।', 422);
  const payload = await body(request);
  const accept = typeof payload === 'object' && payload !== null ? (payload as { accept?: unknown }).accept : undefined;
  if (typeof accept !== 'boolean') return jsonError('VALIDATION_ERROR', 'গ্রহণ বা প্রত্যাখ্যান নির্বাচন করুন।', 422);
  const r = await respondToLink(auth.ctx.userId, linkId, accept, request);
  return r.ok ? ok(r.value) : err(r);
}

export async function handleTechnicianCompanyLinkEnd(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const linkId = await param(ctx, 'linkId');
  if (!linkId) return jsonError('VALIDATION_ERROR', 'লিংক আইডি প্রয়োজন।', 422);
  const r = await technicianEndLink(auth.ctx.userId, linkId, await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

// ── issues ──────────────────────────────────────────────────────────────────────────────────────────────

export async function handleTechnicianCompanyIssues(request: Request): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const status = statusFilter(request);
  const r = await technicianIssues(auth.ctx.userId, status ? { status } : {});
  return r.ok ? ok(r.value) : err(r);
}

/** Fewer straws than issued is a dispute and needs a reason; the service posts the shortfall back to the company. */
export async function handleTechnicianCompanyIssueConfirm(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const issueId = await param(ctx, 'issueId');
  if (!issueId) return jsonError('VALIDATION_ERROR', 'ইস্যু আইডি প্রয়োজন।', 422);
  const r = await confirmIssue(auth.ctx.userId, issueId, await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

// ── own shelf, with the company each lot came from ──────────────────────────────────────────────────────

export async function handleTechnicianCompanyStock(request: Request): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const r = await technicianCompanyStock(auth.ctx.userId);
  return r.ok ? ok(r.value) : err(r);
}

/** Draws straws out of one of the technician's own lots; the lot is the bull and the batch. */
export async function handleTechnicianCompanyStockUse(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const lotId = await param(ctx, 'lotId');
  if (!lotId) return jsonError('VALIDATION_ERROR', 'লট আইডি প্রয়োজন।', 422);
  const r = await technicianUseStraws(auth.ctx.userId, lotId, await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}

/** One lot with its movement history — the lot id is scoped to this technician inside the service. */
export async function handleTechnicianCompanyStockLot(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const lotId = await param(ctx, 'lotId');
  if (!lotId) return jsonError('VALIDATION_ERROR', 'লট আইডি প্রয়োজন।', 422);
  const limitRaw = new URL(request.url).searchParams.get('limit');
  const limit = limitRaw ? Number(limitRaw) : 50;
  const r = await technicianLotDetail(auth.ctx.userId, lotId, Number.isFinite(limit) ? limit : 50);
  return r.ok ? ok(r.value) : err(r);
}

/** Writes straws off as damaged. Leaves the shelf, never counts as an insemination. */
export async function handleTechnicianCompanyStockDamage(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileAiTechnicianActor(request);
  if (!auth.ok) return auth.response;
  const lotId = await param(ctx, 'lotId');
  if (!lotId) return jsonError('VALIDATION_ERROR', 'লট আইডি প্রয়োজন।', 422);
  const r = await technicianDamageStraws(auth.ctx.userId, lotId, await body(request), request);
  return r.ok ? ok(r.value) : err(r);
}
