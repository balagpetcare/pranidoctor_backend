/** HTTP adapter for deworming drug-class rotation plans (admin only). */
import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import type { FlowResult } from '../../service-flow/result.js';
import * as rotation from '../../deworming/rotation.service.js';

type Ctx = { params: Promise<Record<string, string>> };

function respond<T>(r: FlowResult<T>, status = 200): Response {
  return r.ok ? jsonOk(r.data, { status }) : jsonError(r.code, r.message, r.httpStatus);
}
async function readJson(request: Request): Promise<unknown> {
  try { return await request.json(); } catch { return undefined; }
}
const bad = (): Response => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);

/** Rotation cycles are a clinical/commercial setting: super admin / admin only, same as sponsorship. */
async function admin(request: Request): Promise<{ id: string } | Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const role = String(a.actor.role);
  if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') return jsonError('FORBIDDEN', 'এই সেটিং শুধু অ্যাডমিনের জন্য।', 403);
  return { id: a.actor.id };
}

const ident = /^[A-Za-z0-9_\- ]{1,64}$/;
function key(request: Request): { targetCode: string; speciesFamily: string } | null {
  const q = new URL(request.url).searchParams;
  const targetCode = q.get('targetCode') ?? '';
  const speciesFamily = q.get('speciesFamily') ?? '';
  return ident.test(targetCode) && ident.test(speciesFamily) ? { targetCode, speciesFamily } : null;
}

export async function handleRotationList(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  return jsonOk({ plans: await rotation.listRotationPlans() });
}

export async function handleRotationCandidates(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const k = key(request);
  if (!k) return bad();
  return jsonOk({ candidates: await rotation.rotationCandidateClasses(k.targetCode, k.speciesFamily) });
}

const saveSchema = z.object({
  targetCode: z.string().trim().min(1).max(64),
  speciesFamily: z.string().trim().min(1).max(24),
  steps: z.array(z.object({ stepNo: z.number().int().min(1), drugClass: z.string().trim().min(1).max(64) })).max(20),
  noteInternal: z.string().trim().max(1000).nullish(),
}).strict();

export async function handleRotationSave(request: Request): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const p = saveSchema.safeParse(await readJson(request));
  if (!p.success) return bad();
  const d = p.data;
  return respond(await rotation.saveRotationPlan(d.targetCode, d.speciesFamily, d.steps, a.id, d.noteInternal ?? null));
}

export async function handleRotationDelete(request: Request, ctx: Ctx): Promise<Response> {
  const a = await admin(request);
  if (a instanceof Response) return a;
  const id = (await ctx.params).id;
  if (!id) return bad();
  return respond(await rotation.deleteRotationPlan(id));
}
