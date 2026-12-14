/**
 * HTTP adapter for the deworming engine — admin side (targets, rules, review workflow, rule-pack import).
 * User-app endpoints (plans, events, reminders) come in a later phase.
 */
import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import * as rules from '../../deworming/rule.service.js';
import type { FlowResult } from '../../service-flow/result.js';
import type { RuleStatus } from '../../vaccination/rule.rules.js';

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
const codeParam = (v: string | undefined) => (v && /^[A-Za-z0-9_]{1,96}$/.test(v) ? v : null);

async function admin(request: Request): Promise<{ id: string } | Response> {
  const a = await requireAdminApiActor(request);
  return a.ok ? { id: a.actor.id } : a.response;
}

// ── catalog / targets ────────────────────────────────────────────────────────

const targetCreate = z.object({ code: z.string().min(2).max(48), nameBn: z.string().min(1).max(160), nameEn: z.string().min(1).max(160), notesBn: z.string().max(1000).nullable().optional(), sortOrder: z.number().int().optional() }).strict();
const targetPatch = targetCreate.omit({ code: true }).partial().strict();

export async function handleAdminCatalogGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk(await rules.adminCatalog());
}
export async function handleAdminTargetCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = targetCreate.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await rules.adminCreateTarget({ code: p.data.code, nameBn: p.data.nameBn, nameEn: p.data.nameEn, ...(p.data.notesBn !== undefined ? { notesBn: p.data.notesBn } : {}), ...(p.data.sortOrder !== undefined ? { sortOrder: p.data.sortOrder } : {}) }), 201);
}
export async function handleAdminTargetPatch(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const code = codeParam((await ctx.params).code);
  const p = targetPatch.safeParse(await readJson(request));
  if (!code || !p.success) return bad();
  return respond(
    await rules.adminPatchTarget(code, {
      ...(p.data.nameBn !== undefined ? { nameBn: p.data.nameBn } : {}),
      ...(p.data.nameEn !== undefined ? { nameEn: p.data.nameEn } : {}),
      ...(p.data.notesBn !== undefined ? { notesBn: p.data.notesBn } : {}),
      ...(p.data.sortOrder !== undefined ? { sortOrder: p.data.sortOrder } : {}),
    }),
  );
}
export async function handleAdminTargetStatus(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const code = codeParam((await ctx.params).code);
  const p = z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']) }).strict().safeParse(await readJson(request));
  if (!code || !p.success) return bad();
  return respond(await rules.adminSetTargetStatus(code, p.data.status));
}
export async function handleAdminTargetDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const code = codeParam((await ctx.params).code);
  return code ? respond(await rules.adminDeleteTarget(code)) : bad();
}

// ── rules + versions ─────────────────────────────────────────────────────────

const bandSchema = z.object({ fromAgeDays: z.number().int(), toAgeDays: z.number().int().nullable(), intervalDays: z.number().int().nullable(), graceDays: z.number().int() }).strict();
const repro = z.enum(['NO_RESTRICTION', 'PRODUCT_CHECK', 'VET_REVIEW', 'DEFER', 'CONTRAINDICATED']);
const contentSchema = z
  .object({
    groupCodes: z.array(z.string().max(48)).max(20),
    scheduleMode: z.enum(['ROUTINE', 'ON_INDICATION']),
    sex: z.enum(['ALL', 'MALE', 'FEMALE']),
    minAgeDays: z.number().int().nullable(),
    maxAgeDays: z.number().int().nullable(),
    bands: z.array(bandSchema).max(30),
    weightRequired: z.boolean(),
    weightMaxAgeDays: z.number().int().nullable(),
    pregnancyPolicy: repro.nullable(),
    lactationPolicy: repro.nullable(),
    unknownHistoryPolicy: z.enum(['DUE_NOW', 'VET_REVIEW']).nullable(),
    instructionsBn: z.string().max(4000).nullable(),
    sourceNote: z.string().max(2000).nullable(),
  })
  .strict();

export async function handleAdminRulesGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk({ rules: await rules.adminListRules() });
}
export async function handleAdminRuleCreate(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z.object({ code: z.string().max(96), targetCode: z.string().max(48) }).strict().safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await rules.adminCreateRule(p.data), 201);
}
export async function handleAdminVersionCreate(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = contentSchema.safeParse(await readJson(request));
  const ruleId = (await ctx.params).id;
  if (!p.success || !ruleId) return bad();
  return respond(await rules.adminCreateVersion(ruleId, p.data, a.id), 201);
}
export async function handleAdminVersionUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = contentSchema.safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  return respond(await rules.adminUpdateDraft(id, p.data));
}
export async function handleAdminVersionTransition(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = z
    .object({ to: z.enum(['DRAFT', 'IN_REVIEW', 'APPROVED', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN']), effectiveFromKey: dateKey.nullable().optional(), effectiveUntilKey: dateKey.nullable().optional() })
    .strict()
    .safeParse(await readJson(request));
  const id = (await ctx.params).id;
  if (!p.success || !id) return bad();
  if (p.data.to === 'IN_REVIEW' || p.data.to === 'APPROVED' || p.data.to === 'ACTIVE') {
    return jsonError('USE_VERIFICATION_CENTER', 'রুলের রিভিউ/অনুমোদন/চালু এখন “ভেরিফিকেশন সেন্টার” থেকে হয়।', 409);
  }
  return respond(
    await rules.adminTransition(id, p.data.to as RuleStatus, a.id, {
      ...(p.data.effectiveFromKey !== undefined ? { effectiveFromKey: p.data.effectiveFromKey } : {}),
      ...(p.data.effectiveUntilKey !== undefined ? { effectiveUntilKey: p.data.effectiveUntilKey } : {}),
    }),
  );
}
export async function handleAdminVersionDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  return id ? respond(await rules.adminDeleteDraft(id)) : bad();
}
export async function handleAdminRuleImport(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const body = (await readJson(request)) as { dryRun?: unknown; pack?: unknown } | undefined;
  if (!body || body.pack === undefined) return bad();
  return jsonOk(await rules.adminImportRulePack(body.pack, a.id, { dryRun: body.dryRun === true }));
}
