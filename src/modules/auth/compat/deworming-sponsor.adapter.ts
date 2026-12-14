/** HTTP adapter for deworming brand-priority lists (admin only, backend-only data). */
import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import type { FlowResult } from '../../service-flow/result.js';
import * as sponsor from '../../deworming/sponsor.service.js';
import * as preview from '../../deworming/sponsor.preview.service.js';

type Ctx = { params: Promise<Record<string, string>> };

function respond<T>(r: FlowResult<T>, status = 200): Response {
  return r.ok ? jsonOk(r.data, { status }) : jsonError(r.code, r.message, r.httpStatus);
}
async function readJson(request: Request): Promise<unknown> {
  try { return await request.json(); } catch { return undefined; }
}
const bad = (): Response => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Brand priority is a commercial setting: super admin / admin only. */
async function admin(request: Request): Promise<{ id: string } | Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const role = String(a.actor.role);
  if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') return jsonError('FORBIDDEN', 'এই সেটিং শুধু অ্যাডমিনের জন্য।', 403);
  return { id: a.actor.id };
}

const saveSchema = z.object({
  genericKey: z.string().trim().min(1).max(160),
  dosageForm: z.string().trim().min(1).max(24),
  speciesFamily: z.string().trim().min(1).max(24),
  productIds: z.array(z.string().min(1).max(64)).min(1).max(20),
  isActive: z.boolean().optional(),
  effectiveFromKey: dateKey.nullish(),
  effectiveUntilKey: dateKey.nullish(),
  noteInternal: z.string().trim().max(1000).nullish(),
}).strict();

export async function handleSponsorGet(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const [lists, opts] = await Promise.all([sponsor.listSponsorLists(), sponsor.sponsorOptions()]);
  return jsonOk({ lists, options: opts.options, families: opts.families });
}

export async function handleSponsorCandidates(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const q = new URL(request.url).searchParams;
  const genericKey = q.get('genericKey');
  const dosageForm = q.get('dosageForm');
  const speciesFamily = q.get('speciesFamily');
  if (!genericKey || !dosageForm || !speciesFamily) return bad();
  return jsonOk({ candidates: await sponsor.sponsorCandidates(genericKey, dosageForm, speciesFamily) });
}

export async function handleSponsorCoverage(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const family = new URL(request.url).searchParams.get('speciesFamily') ?? 'CATTLE';
  if (!/^[A-Z_]{2,24}$/.test(family)) return bad();
  return jsonOk(await sponsor.sponsorCoverage(family));
}

export async function handleSponsorSave(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = saveSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  const d = p.data;
  return respond(await sponsor.saveSponsorList({
    genericKey: d.genericKey, dosageForm: d.dosageForm, speciesFamily: d.speciesFamily, productIds: d.productIds,
    ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
    ...(d.effectiveFromKey !== undefined ? { effectiveFromKey: d.effectiveFromKey } : {}),
    ...(d.effectiveUntilKey !== undefined ? { effectiveUntilKey: d.effectiveUntilKey } : {}),
    ...(d.noteInternal !== undefined ? { noteInternal: d.noteInternal } : {}),
  }, a.id));
}

export async function handleSponsorDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  if (!id) return bad();
  return respond(await sponsor.deleteSponsorList(id, a.id));
}

const ident = /^[A-Za-z0-9_+.\- ]{1,160}$/;
function listKey(request: Request): { genericKey: string; dosageForm: string; speciesFamily: string } | null {
  const q = new URL(request.url).searchParams;
  const genericKey = q.get('genericKey') ?? '';
  const dosageForm = q.get('dosageForm') ?? '';
  const speciesFamily = q.get('speciesFamily') ?? '';
  return ident.test(genericKey) && ident.test(dosageForm) && ident.test(speciesFamily) ? { genericKey, dosageForm, speciesFamily } : null;
}

export async function handleSponsorHistory(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const k = listKey(request);
  if (!k) return bad();
  return jsonOk({ items: await sponsor.sponsorHistory(k.genericKey, k.dosageForm, k.speciesFamily) });
}

const states = {
  repro: ['PREGNANT', 'NOT_PREGNANT', 'NOT_APPLICABLE', 'UNKNOWN'] as const,
  lact: ['LACTATING', 'NOT_LACTATING', 'NOT_APPLICABLE', 'UNKNOWN'] as const,
};

/** Without targetCode/groupCode: the choices for the preview pickers. With them: the simulated vet result. */
export async function handleSponsorPreview(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const k = listKey(request);
  if (!k) return bad();
  const q = new URL(request.url).searchParams;
  const targetCode = q.get('targetCode');
  const groupCode = q.get('groupCode');
  if (!targetCode || !groupCode) return jsonOk(await preview.previewOptions(k.genericKey, k.dosageForm, k.speciesFamily));
  const rs = q.get('reproductiveState') ?? 'UNKNOWN';
  const ls = q.get('lactationState') ?? 'UNKNOWN';
  const reproductiveState = states.repro.find((x) => x === rs) ?? 'UNKNOWN';
  const lactationState = states.lact.find((x) => x === ls) ?? 'UNKNOWN';
  const excludeProductIds = (q.get('excludeProductIds') ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50);
  return jsonOk(await preview.previewSuggest({ ...k, targetCode, groupCode, animal: { reproductiveState, lactationState }, excludeProductIds }));
}

const copySchema = z.object({ fromFamily: z.string().trim().min(2).max(24), toFamily: z.string().trim().min(2).max(24), dryRun: z.boolean().optional() }).strict();

export async function handleSponsorCopy(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = copySchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  return respond(await sponsor.copySponsorLists(p.data.fromFamily, p.data.toFamily, a.id, p.data.dryRun ?? false));
}
