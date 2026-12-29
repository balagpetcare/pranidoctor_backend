import { z } from 'zod';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { IDENTIFIER_KINDS } from '../../farm-ops/animal-identifiers.rules.js';
import { addIdentifier, findIdentifier, hideIdentifier } from '../../farm-ops/animal-identifiers.service.js';

type Context = { params: Promise<Record<string, string>> };
const body = z.object({ kind: z.enum(IDENTIFIER_KINDS), value: z.string().trim().min(1).max(120) }).strict();
const out = (r: { ok: true; data: object } | { ok: false; code: string; message: string; httpStatus: number }) =>
  r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);

export async function handleIdentifierAdd(request: Request, ctx: Context) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!id || !parsed.success) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়।', 422);
  return out(await addIdentifier(auth.ctx.customerProfileId, id, parsed.data.kind, parsed.data.value));
}

export async function handleIdentifierHide(request: Request, ctx: Context) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id, identifierId } = await ctx.params;
  if (!id || !identifierId) return jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়।', 422);
  return out(await hideIdentifier(auth.ctx.customerProfileId, id, identifierId));
}

export async function handleIdentifierSearch(request: Request) {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  return out(await findIdentifier(auth.ctx.customerProfileId, new URL(request.url).searchParams.get('value') ?? ''));
}
