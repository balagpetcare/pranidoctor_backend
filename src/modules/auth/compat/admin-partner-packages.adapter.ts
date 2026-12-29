import { z } from 'zod';

import { requireAdminApiActor, requireAdminPanelApiAccess } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { adminOverview, decideInvoice, listInvoices, listMembers, savePackage, updateMember } from '../../partner-packages/partner-package.admin.js';
import type { PackageResult } from '../../partner-packages/partner-package.payments.js';
import { isDateKey, isMonthKey, MANUAL_METHODS } from '../../partner-packages/partner-package.rules.js';
import { savePackageSettings, type AdminActor } from '../../partner-packages/partner-package.settings.js';

type Ctx = { params: Promise<{ id: string }> };
type MemberCtx = { params: Promise<{ kind: string; id: string }> };

const respond = <T>(r: PackageResult<T>): Response => (r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus));
const bad = () => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);

/** Money and access: only full admins may change them. */
async function writeRequest<S extends z.ZodTypeAny>(
  request: Request,
  schema: S,
): Promise<{ ok: true; actor: AdminActor; body: z.output<S> } | { ok: false; response: Response }> {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') {
    return { ok: false, response: jsonError('FORBIDDEN', 'অনুমতি নেই।', 403) };
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? { ok: true, actor: auth.actor, body: parsed.data } : { ok: false, response: bad() };
}

const kindSchema = z.enum(['DOCTOR', 'AI_TECHNICIAN']);
const note = z.string().trim().max(400).nullable().transform((v) => v || null);

const settingsSchema = z
  .object({
    doctorRequiredFrom: z.string().refine(isDateKey).nullable(),
    doctorGraceDays: z.number().int().min(0).max(30),
    technicianBillingFrom: z.string().refine(isMonthKey).nullable(),
    technicianDueDay: z.number().int().min(1).max(28),
    warnDays: z.number().int().min(1).max(15),
    onlinePayment: z.boolean(),
    manualAccounts: z
      .array(z.object({ method: z.enum(MANUAL_METHODS), number: z.string().trim().min(5).max(60), note: z.string().trim().max(200) }).strict())
      .max(8),
  })
  .strict();

/** GET /api/admin/partner-packages */
export async function handleGetOverview(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  return denied ?? jsonOk(await adminOverview());
}

/** PUT /api/admin/partner-packages */
export async function handlePutSettings(request: Request): Promise<Response> {
  const input = await writeRequest(request, settingsSchema);
  if (!input.ok) return input.response;
  await savePackageSettings(input.body, input.actor);
  return jsonOk(await adminOverview());
}

const count = z.number().int().min(1).max(1000).nullable();
const packageSchema = z
  .object({
    nameBn: z.string().trim().min(2).max(80),
    nameEn: z.string().trim().min(2).max(80),
    descriptionBn: note,
    descriptionEn: note,
    priceBdt: z.number().min(1).max(1_000_000),
    durationMonths: z.number().int().min(1).max(12),
    contactsMin: count,
    contactsMax: count,
    maxDistricts: z.number().int().min(1).max(5).nullable(),
    isActive: z.boolean(),
    sortOrder: z.number().int().min(0).max(1000),
  })
  .strict()
  .refine((p) => p.contactsMin === null || p.contactsMax === null || p.contactsMin <= p.contactsMax);

/** POST /api/admin/partner-packages/packages */
export async function handleCreatePackage(request: Request): Promise<Response> {
  const input = await writeRequest(request, packageSchema);
  return input.ok ? respond(await savePackage(null, input.body, input.actor)) : input.response;
}

/** PUT /api/admin/partner-packages/packages/:id */
export async function handleUpdatePackage(request: Request, ctx: Ctx): Promise<Response> {
  const input = await writeRequest(request, packageSchema);
  return input.ok ? respond(await savePackage((await ctx.params).id, input.body, input.actor)) : input.response;
}

const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(5000).catch(1),
  q: z.string().trim().max(80).optional().transform((v) => v || undefined),
  kind: kindSchema.optional().catch(undefined),
  status: z.enum(['DUE', 'SUBMITTED', 'PAID', 'WAIVED', 'DUPLICATE']).optional().catch(undefined),
});
const queryOf = (request: Request) => listQuery.parse(Object.fromEntries(new URL(request.url).searchParams));

/** GET /api/admin/partner-packages/members?kind=&q=&page= */
export async function handleListMembers(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  if (denied) return denied;
  const { kind, page, q } = queryOf(request);
  return jsonOk(await listMembers(kind ?? 'DOCTOR', { page, q }));
}

const memberSchema = z
  .object({
    extendDays: z.number().int().min(0).max(366),
    freeUntil: z.string().refine(isDateKey).nullable(),
    customFeeBdt: z.number().min(0).max(1_000_000).nullable(),
    adminNote: note,
  })
  .strict();

/** PUT /api/admin/partner-packages/members/:kind/:id */
export async function handleUpdateMember(request: Request, ctx: MemberCtx): Promise<Response> {
  const { kind: rawKind, id } = await ctx.params;
  const kind = kindSchema.safeParse(rawKind);
  if (!kind.success) return bad();
  const input = await writeRequest(request, memberSchema);
  return input.ok ? respond(await updateMember(kind.data, id, input.body, input.actor)) : input.response;
}

/** GET /api/admin/partner-packages/invoices?status=&kind=&q=&page= */
export async function handleListInvoices(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  return denied ?? jsonOk(await listInvoices(queryOf(request)));
}

const decisionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['APPROVE', 'REJECT', 'WAIVE']), note }).strict(),
  z.object({ action: z.literal('RECORD'), method: z.enum([...MANUAL_METHODS, 'CASH']), trxRef: z.string().trim().max(60).nullable(), note }).strict(),
]);

/** POST /api/admin/partner-packages/invoices/:id/decide */
export async function handleDecideInvoice(request: Request, ctx: Ctx): Promise<Response> {
  const input = await writeRequest(request, decisionSchema);
  return input.ok ? respond(await decideInvoice((await ctx.params).id, input.body, input.actor)) : input.response;
}
