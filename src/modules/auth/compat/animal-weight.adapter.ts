import { z } from 'zod';

import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import { WEIGHT_PURPOSES, createPrismaWeightStore, getWeightConfig, getWeightView, previewTape, recordWeight, saveWeightConfig, type WeightConfig, type WeightPurpose } from '../../animal-weight/index.js';

type Ctx = { params: Promise<{ id: string }> };

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
const bad = (detail?: unknown) => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422, detail === undefined ? undefined : { detail });
const issues = (e: z.ZodError): string[] => e.issues.map((i) => `${i.path.join('.')}: ${i.message}`);

function failure(r: { httpStatus: number; code: string; messageBn: string; extra?: Record<string, unknown> }): Response {
  return jsonError(r.code, r.messageBn, r.httpStatus, r.extra);
}

const purposeOf = (request: Request): WeightPurpose => {
  const raw = new URL(request.url).searchParams.get('purpose')?.toUpperCase() ?? 'GENERAL';
  return (WEIGHT_PURPOSES as readonly string[]).includes(raw) ? (raw as WeightPurpose) : 'GENERAL';
};

/** GET /api/mobile/animals/:id/weight?purpose= — current weight (valid / stale / missing), history for the chart, daily gain, rules. */
export async function handleWeightGet(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const r = await getWeightView(createPrismaWeightStore(), auth.ctx.customerProfileId, id, purposeOf(request), new Date());
  return r.ok ? jsonOk(r.data) : failure(r);
}

const previewSchema = z.object({ heartGirthCm: z.number(), bodyLengthCm: z.number() }).strict();

/** POST /api/mobile/animals/:id/weight/preview — tape measure (cm) → weight, error band and the adjustment limits. */
export async function handleWeightPreview(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const p = previewSchema.safeParse(await readJson(request));
  if (!p.success) return bad(issues(p.error));
  const r = await previewTape(createPrismaWeightStore(), auth.ctx.customerProfileId, id, p.data.heartGirthCm, p.data.bodyLengthCm);
  return r.ok ? jsonOk(r.data) : failure(r);
}

const recordSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('TAPE'), heartGirthCm: z.number(), bodyLengthCm: z.number(), weightKg: z.number(), acknowledgeJump: z.boolean().optional() }).strict(),
  z.object({ method: z.literal('KNOWN'), weightKg: z.number(), acknowledgeJump: z.boolean().optional() }).strict(),
]);

/** POST /api/mobile/animals/:id/weight — confirm a weight (tape + optional adjustment, or a known weight). */
export async function handleWeightRecord(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const p = recordSchema.safeParse(await readJson(request));
  if (!p.success) return bad(issues(p.error));
  const r = await recordWeight(createPrismaWeightStore(), auth.ctx.customerProfileId, id, p.data, new Date());
  return r.ok ? jsonOk(r.data, { status: 201 }) : failure(r);
}

const range = z.tuple([z.number(), z.number()]);
const configPatchSchema = z
  .object({
    tapeDivisor: z.number(),
    errorPercent: z.number(),
    adjustLimitPercent: z.number(),
    jumpWarnPercent: z.number(),
    jumpWindowDays: z.number(),
    validityDays: z.object({ fattening: z.number(), other: z.number() }).partial().strict(),
    girthRangeCm: range,
    lengthRangeCm: range,
    knownWeightRangeKg: range,
    gainWindowDays: z.number(),
  })
  .partial()
  .strict();

/** GET /api/admin/animal-weight/config */
export async function handleAdminWeightConfigGet(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  return jsonOk({ config: await getWeightConfig() });
}

/** PUT /api/admin/animal-weight/config — validity days, adjustment limit, jump warning, tape divisor and ranges. */
export async function handleAdminWeightConfigPut(request: Request): Promise<Response> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a.response;
  const p = configPatchSchema.safeParse(await readJson(request));
  if (!p.success) return bad(issues(p.error));
  const r = await saveWeightConfig(p.data as Partial<WeightConfig>);
  return r.ok ? jsonOk({ config: r.data }) : jsonError(r.code, r.message, r.httpStatus);
}
