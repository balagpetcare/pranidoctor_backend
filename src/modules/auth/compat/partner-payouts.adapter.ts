import { z } from 'zod';

import { requireAdminApiActor, requireAdminPanelApiAccess } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { addAccount, listForReview, listMyAccounts, removeAccount, reviewAccount, setDefaultAccount } from '../../partner-payouts/account.service.js';
import { approveBatch, buildDraft, cancelBatch, createHold, exportBatch, getBatch, importResults, listBatches, listHolds, releaseHold } from '../../partner-payouts/batch.service.js';
import { createRule, endRule, listRules } from '../../partner-payouts/commission.service.js';
import { myPayoutSummary, setAutoPayout } from '../../partner-payouts/partner.service.js';
import { MONTH_KEY } from '../../partner-payouts/payout.rules.js';
import { getSettings, saveSettings } from '../../partner-payouts/settings.service.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { spendGrant } from '../../partner-otp/otp.service.js';
import type { OtpPurpose } from '../../partner-otp/otp.rules.js';
import type { FlowResult } from '../../service-flow/result.js';

type Ctx = { params: Promise<{ id: string }> };

const respond = <T>(r: FlowResult<T>): Response => (r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus));
const bad = () => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);

/** A payout change needs the code sent to the partner's phone; the grant works once. */
async function needOtp(userId: string, purpose: OtpPurpose, grant: string | undefined): Promise<Response | null> {
  const denied = await spendGrant(userId, purpose, grant);
  return denied ? jsonError(denied.code, denied.message, denied.httpStatus) : null;
}
const grantOnly = z.object({ otpToken: z.string().max(200).optional() }).strict();

/** Money: only full admins write. Reading is open to anyone with panel access. */
async function admin(request: Request) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth;
  if (auth.actor.role !== 'ADMIN' && auth.actor.role !== 'SUPER_ADMIN') return { ok: false as const, response: jsonError('FORBIDDEN', 'অনুমতি নেই।', 403) };
  return auth;
}
async function body<S extends z.ZodTypeAny>(request: Request, schema: S): Promise<z.output<S> | null> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

// ───────────────────────────── Partner app ─────────────────────────────

/** GET /api/mobile/partner/payouts */
export async function handleMySummary(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const s = await myPayoutSummary(auth.userId);
  return s ? jsonOk(s) : jsonError('NOT_A_PARTNER', 'পেআউট শুধু ডাক্তার ও এআই টেকনিশিয়ানের জন্য।', 403);
}

/** PUT /api/mobile/partner/payouts/auto  { enabled } */
export async function handleSetAuto(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, z.object({ enabled: z.boolean(), otpToken: z.string().max(200).optional() }).strict());
  if (!b) return bad();
  const denied = await needOtp(auth.userId, 'PAYOUT_AUTO', b.otpToken);
  if (denied) return denied;
  return jsonOk({ enabled: await setAutoPayout(auth.userId, b.enabled) });
}

/** GET /api/mobile/partner/payout-accounts */
export async function handleMyAccounts(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return jsonOk({ accounts: await listMyAccounts(auth.userId) });
}

const accountSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('BANK'), accountName: z.string().trim().min(3).max(120), bankName: z.string().trim().min(2).max(80), accountNumber: z.string().trim().min(8).max(30), branchName: z.string().trim().max(80).optional(), routingNumber: z.string().trim().max(12).optional(), otpToken: z.string().max(200).optional() }).strict(),
  z.object({ method: z.enum(['BKASH', 'NAGAD', 'ROCKET']), accountName: z.string().trim().min(3).max(120), mobileNumber: z.string().trim().min(10).max(20), otpToken: z.string().max(200).optional() }).strict(),
]);

/** POST /api/mobile/partner/payout-accounts */
export async function handleAddAccount(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, accountSchema);
  if (!b) return bad();
  const denied = await needOtp(auth.userId, 'PAYOUT_ACCOUNT_ADD', b.otpToken);
  if (denied) return denied;
  const { otpToken: _spent, ...account } = b;
  return respond(await addAccount(auth.userId, account));
}

/** POST /api/mobile/partner/payout-accounts/:id/default */
export async function handleDefaultAccount(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, grantOnly);
  if (!b) return bad();
  const denied = await needOtp(auth.userId, 'PAYOUT_ACCOUNT_CHANGE', b.otpToken);
  if (denied) return denied;
  return respond(await setDefaultAccount(auth.userId, (await ctx.params).id));
}

/** DELETE /api/mobile/partner/payout-accounts/:id */
export async function handleRemoveAccount(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, grantOnly);
  if (!b) return bad();
  const denied = await needOtp(auth.userId, 'PAYOUT_ACCOUNT_CHANGE', b.otpToken);
  if (denied) return denied;
  return respond(await removeAccount(auth.userId, (await ctx.params).id));
}

// ───────────────────────────── Admin ─────────────────────────────

/** GET /api/admin/payouts/batches */
export async function handleListBatches(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  return denied ?? jsonOk({ batches: await listBatches() });
}

/** POST /api/admin/payouts/batches  { periodKey? }  Builds or rebuilds a draft. */
export async function handleBuildDraft(request: Request): Promise<Response> {
  const auth = await admin(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, z.object({ periodKey: z.string().regex(MONTH_KEY).optional() }).strict());
  return b ? respond(await buildDraft({ actor: auth.actor, ...(b.periodKey ? { periodKey: b.periodKey } : {}) })) : bad();
}

/** GET /api/admin/payouts/batches/:id */
export async function handleGetBatch(request: Request, ctx: Ctx): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  if (denied) return denied;
  const b = await getBatch((await ctx.params).id);
  return b ? jsonOk(b) : jsonError('NOT_FOUND', 'ব্যাচ পাওয়া যায়নি।', 404);
}

/** POST /api/admin/payouts/batches/:id/approve */
export async function handleApproveBatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await admin(request);
  return auth.ok ? respond(await approveBatch(auth.actor, (await ctx.params).id)) : auth.response;
}

/** POST /api/admin/payouts/batches/:id/cancel  { reason } */
export async function handleCancelBatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await admin(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, z.object({ reason: z.string().trim().min(3).max(200) }).strict());
  return b ? respond(await cancelBatch(auth.actor, (await ctx.params).id, b.reason)) : bad();
}

/** GET /api/admin/payouts/batches/:id/export  Downloads the payment file (CSV). */
export async function handleExportBatch(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await admin(request);
  if (!auth.ok) return auth.response;
  const r = await exportBatch(auth.actor, (await ctx.params).id);
  if (!r.ok) return jsonError(r.code, r.message, r.httpStatus);
  return new Response(r.data.csv, {
    status: 200,
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${r.data.filename}"`, 'cache-control': 'no-store' },
  });
}

const resultsSchema = z
  .object({
    rows: z.array(z.object({ reference: z.string().trim().min(5).max(24), status: z.enum(['PAID', 'FAILED']), bankRef: z.string().trim().max(64).optional(), reason: z.string().trim().max(200).optional() }).strict()).min(1).max(5000),
  })
  .strict();

/** POST /api/admin/payouts/batches/:id/results */
export async function handleResults(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await admin(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, resultsSchema);
  return b ? respond(await importResults(auth.actor, (await ctx.params).id, b.rows)) : bad();
}

/** GET /api/admin/payouts/settings */
export async function handleGetSettings(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  return denied ?? jsonOk(await getSettings());
}

const settingsSchema = z
  .object({
    autoEnabled: z.boolean(),
    minPayoutBdt: z.number().min(0).max(100000),
    waitHours: z.number().int().min(0).max(720),
    accountWaitHours: z.number().int().min(0).max(720),
    hourOfDay: z.number().int().min(6).max(20),
    emergencyStop: z.boolean(),
    holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(80),
  })
  .strict();

/** PUT /api/admin/payouts/settings */
export async function handlePutSettings(request: Request): Promise<Response> {
  const auth = await admin(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, settingsSchema);
  return b ? respond(await saveSettings(auth.actor, b)) : bad();
}

/** GET /api/admin/payouts/commission-rules */
export async function handleListRules(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  return denied ?? jsonOk({ rules: await listRules() });
}

const ruleSchema = z
  .object({
    providerKind: z.enum(['DOCTOR', 'AI_TECHNICIAN']).nullable(),
    providerId: z.string().trim().min(1).max(40).nullable(),
    offeringId: z.string().trim().min(1).max(40).nullable(),
    deliveryMode: z.enum(['ONLINE_CONSULTATION', 'HOME_VISIT', 'CLINIC_VISIT', 'EMERGENCY_CALL', 'EMERGENCY_HOME', 'FIELD_SERVICE']).nullable(),
    speciesGroup: z.enum(['pet', 'livestock']).nullable(),
    platformPct: z.number().nullable(),
    platformFlatBdt: z.number().nullable(),
    processingPct: z.number(),
    minFeeBdt: z.number().nullable(),
    validFrom: z.string().datetime(),
    note: z.string().trim().max(200).nullable(),
  })
  .strict();

/** POST /api/admin/payouts/commission-rules */
export async function handleCreateRule(request: Request): Promise<Response> {
  const auth = await admin(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, ruleSchema);
  return b ? respond(await createRule(auth.actor, { ...b, validFrom: new Date(b.validFrom) })) : bad();
}

/** POST /api/admin/payouts/commission-rules/:id/end */
export async function handleEndRule(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await admin(request);
  return auth.ok ? respond(await endRule(auth.actor, (await ctx.params).id)) : auth.response;
}

/** GET /api/admin/payouts/accounts?status=PENDING */
export async function handleListAccounts(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  if (denied) return denied;
  const status = z.enum(['PENDING', 'APPROVED', 'REJECTED']).catch('PENDING').parse(new URL(request.url).searchParams.get('status') ?? 'PENDING');
  return jsonOk({ accounts: await listForReview(status) });
}

/** POST /api/admin/payouts/accounts/:id/review  { decision, note? } */
export async function handleReviewAccount(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await admin(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(400).nullable().optional() }).strict());
  return b ? respond(await reviewAccount(auth.actor, (await ctx.params).id, b.decision, b.note ?? null)) : bad();
}

/** GET /api/admin/payouts/holds */
export async function handleListHolds(request: Request): Promise<Response> {
  const denied = await requireAdminPanelApiAccess(request);
  return denied ?? jsonOk({ holds: await listHolds() });
}

/** POST /api/admin/payouts/holds  { userId | servicePaymentId, reason } */
export async function handleCreateHold(request: Request): Promise<Response> {
  const auth = await admin(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, z.object({ userId: z.string().min(1).max(40).optional(), servicePaymentId: z.string().min(1).max(40).optional(), reason: z.string().trim().min(3).max(200) }).strict());
  return b ? respond(await createHold(auth.actor, b)) : bad();
}

/** POST /api/admin/payouts/holds/:id/release */
export async function handleReleaseHold(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await admin(request);
  return auth.ok ? respond(await releaseHold(auth.actor, (await ctx.params).id)) : auth.response;
}
