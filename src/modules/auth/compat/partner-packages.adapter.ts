import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import {
  choosePackage,
  startOnlinePayment,
  submitManualPayment,
  verifyInvoicePayments,
  type PackageResult,
} from '../../partner-packages/partner-package.payments.js';
import { MANUAL_METHODS } from '../../partner-packages/partner-package.rules.js';
import { getPartnerPackage } from '../../partner-packages/partner-package.service.js';
import { getTrafficReport } from '../../partner-packages/partner-traffic.service.js';

type Ctx = { params: Promise<{ id: string }> };

const respond = <T>(r: PackageResult<T>): Response => (r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus));
const bad = () => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);

/** GET /api/mobile/partner/package */
export async function handleGetPackage(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await getPartnerPackage(auth.userId));
}

/** POST /api/mobile/partner/package  { packageCode } */
export async function handleChoosePackage(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const body = z.object({ packageCode: z.string().min(1).max(40) }).strict().safeParse(await request.json().catch(() => null));
  return body.success ? respond(await choosePackage(auth.userId, body.data.packageCode)) : bad();
}

/** POST /api/mobile/partner/package/invoices/:id/pay */
export async function handlePayInvoice(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await startOnlinePayment(auth.userId, (await ctx.params).id));
}

/** POST /api/mobile/partner/package/invoices/:id/verify */
export async function handleVerifyInvoice(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  return respond(await verifyInvoicePayments(auth.userId, (await ctx.params).id));
}

const manualSchema = z
  .object({
    method: z.enum(MANUAL_METHODS),
    trxRef: z.string().trim().min(4).max(60),
    payerNumber: z.string().trim().max(20).optional(),
  })
  .strict();

/** POST /api/mobile/partner/package/invoices/:id/manual  { method, trxRef, payerNumber? } */
export async function handleManualPayment(request: Request, ctx: Ctx): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const body = manualSchema.safeParse(await request.json().catch(() => null));
  return body.success ? respond(await submitManualPayment(auth.userId, (await ctx.params).id, body.data)) : bad();
}

/** GET /api/mobile/partner/traffic?month=yyyy-mm&kind=DOCTOR|AI_TECHNICIAN */
export async function handleGetTraffic(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const query = new URL(request.url).searchParams;
  return respond(await getTrafficReport(auth.userId, { month: query.get('month') ?? undefined, kind: query.get('kind') ?? undefined }));
}
