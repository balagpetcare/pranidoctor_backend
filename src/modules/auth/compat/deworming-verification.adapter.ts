/** HTTP adapter for the deworming verification center (admin side). */
import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import type { FlowResult } from '../../service-flow/result.js';
import * as v from '../../deworming/verification.service.js';

type Ctx = { params: Promise<Record<string, string>> };

function respond<T>(r: FlowResult<T>, status = 200): Response {
  return r.ok ? jsonOk(r.data, { status }) : jsonError(r.code, r.message, r.httpStatus);
}
async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
const bad = (): Response => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const note = z.string().trim().max(2000);
const checklist = z.record(z.string().max(48), z.boolean());

async function actor(request: Request): Promise<v.Actor | Response> {
  const a = await requireAdminApiActor(request);
  return a.ok ? { id: a.actor.id, role: String(a.actor.role) } : a.response;
}

export async function handleVerificationMe(request: Request): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  return jsonOk(await v.myContext(a));
}

export async function handleVerificationQueue(request: Request): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  return jsonOk(await v.queue());
}

export async function handleVerificationEvents(request: Request): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  const url = new URL(request.url);
  const t = z.enum(['PRODUCT', 'RULE_VERSION']).safeParse(url.searchParams.get('entityType'));
  const id = url.searchParams.get('entityId');
  if (!t.success || !id) return bad();
  const state = await v.entityState(t.data, id);
  if (!state.ok) return respond(state);
  return jsonOk({ events: await v.listEvents(t.data, id), state: state.data });
}

export async function handleReviewersGet(request: Request): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  return jsonOk({ reviewers: await v.listReviewers() });
}

const grant = z.object({ email: z.string().email().max(200), role: z.enum(['VET_REVIEWER', 'FINAL_APPROVER']), vetLicenseNo: z.string().trim().max(64).nullable().optional() }).strict();
export async function handleReviewerGrant(request: Request): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  const p = grant.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await v.grantReviewer(a, { email: p.data.email, role: p.data.role, ...(p.data.vetLicenseNo !== undefined ? { vetLicenseNo: p.data.vetLicenseNo } : {}) }), 201);
}
export async function handleReviewerRevoke(request: Request): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  const id = new URL(request.url).searchParams.get('id');
  return id ? respond(await v.revokeReviewer(a, id)) : bad();
}

const productAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('SUBMIT') }).strict(),
  z.object({ action: z.literal('VET_PASS'), checklist, note: note.nullable().optional() }).strict(),
  z.object({ action: z.literal('VET_REJECT'), note }).strict(),
  z.object({ action: z.literal('FINAL_APPROVE'), note: note.nullable().optional() }).strict(),
  z.object({ action: z.literal('FINAL_REJECT'), note }).strict(),
  z.object({ action: z.literal('WITHDRAW'), note }).strict(),
]);
export async function handleProductAction(request: Request, ctx: Ctx): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  const p = productAction.safeParse(await readJson(request));
  if (!p.success || !id) return bad();
  return respond(await v.productAction(id, a, p.data as v.ProductAction));
}

const ruleAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('SUBMIT') }).strict(),
  z.object({ action: z.literal('VET_PASS'), checklist, note: note.nullable().optional() }).strict(),
  z.object({ action: z.literal('VET_REJECT'), note }).strict(),
  z.object({ action: z.literal('FINAL_APPROVE'), note: note.nullable().optional() }).strict(),
  z.object({ action: z.literal('FINAL_REJECT'), note }).strict(),
  z.object({ action: z.literal('ACTIVATE'), effectiveFromKey: dateKey.nullable().optional(), effectiveUntilKey: dateKey.nullable().optional() }).strict(),
  z.object({ action: z.literal('WITHDRAW'), note }).strict(),
]);
export async function handleRuleAction(request: Request, ctx: Ctx): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  const p = ruleAction.safeParse(await readJson(request));
  if (!p.success || !id) return bad();
  return respond(await v.ruleAction(id, a, p.data as v.RuleAction));
}

const bulk = z
  .object({
    entityType: z.enum(['PRODUCT', 'RULE_VERSION']),
    ids: z.array(z.string().min(1).max(64)).min(1).max(200),
    action: z.enum(['SUBMIT', 'VET_PASS', 'FINAL_APPROVE', 'WITHDRAW', 'ACTIVATE']),
    attest: z.boolean().optional(),
    note: note.nullable().optional(),
    effectiveFromKey: dateKey.nullable().optional(),
  })
  .strict();
export async function handleBulkAction(request: Request): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  const p = bulk.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(
    await v.bulkAction(p.data.entityType, p.data.ids, a, {
      action: p.data.action,
      ...(p.data.attest !== undefined ? { attest: p.data.attest } : {}),
      ...(p.data.note !== undefined ? { note: p.data.note } : {}),
      ...(p.data.effectiveFromKey !== undefined ? { effectiveFromKey: p.data.effectiveFromKey } : {}),
    }),
  );
}

const companiesBulk = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(200), action: z.enum(['VERIFY', 'DEACTIVATE']), note: note.optional() });

export async function handleCompaniesGet(request: Request): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  const sp = new URL(request.url).searchParams;
  const st = sp.get('status');
  const status = st === 'ACTIVE' || st === 'ALL' ? st : 'PENDING';
  return jsonOk({ companies: await v.listCompanies(status, (sp.get('search') ?? '').trim().slice(0, 80)), roles: await v.rolesOf(a) });
}

export async function handleCompaniesBulk(request: Request): Promise<Response> {
  const a = await actor(request);
  if (a instanceof Response) return a;
  const p = companiesBulk.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await v.bulkCompanies(a, p.data.ids, p.data.action, p.data.note ?? null));
}
