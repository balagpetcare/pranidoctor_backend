import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requirePartnerUser } from '../../partner-auth/partner-guard.js';
import { SIGNED_IN_PURPOSES } from '../../partner-otp/otp.rules.js';
import {
  finishLoginChallenge,
  requestActionOtp,
  resendLoginChallenge,
  spendGrant,
  untrustAllDevices,
  verifyActionOtp,
} from '../../partner-otp/otp.service.js';
import { logoutAllForUser } from '../mobile-auth-credentials.service.js';
import { issuePartnerSession } from './partner-auth.adapter.js';

const bad = () => jsonError('VALIDATION_ERROR', 'তথ্য সঠিক নয়', 422);
async function body<S extends z.ZodTypeAny>(request: Request, schema: S): Promise<z.output<S> | null> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

const purposeSchema = z.enum(SIGNED_IN_PURPOSES as [string, ...string[]]);

/** POST /api/mobile/partner/otp/request  { purpose } — sends a code to the signed-in partner's phone. */
export async function handleOtpRequest(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, z.object({ purpose: purposeSchema }).strict());
  if (!b) return bad();
  const r = await requestActionOtp(auth.userId, b.purpose as (typeof SIGNED_IN_PURPOSES)[number]);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

/** POST /api/mobile/partner/otp/verify  { purpose, code } → { grant } */
export async function handleOtpVerify(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, z.object({ purpose: purposeSchema, code: z.string().min(4).max(12) }).strict());
  if (!b) return bad();
  const r = await verifyActionOtp(auth.userId, b.purpose as (typeof SIGNED_IN_PURPOSES)[number], b.code);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

const deviceFields = {
  deviceKey: z.string().min(1).max(128).optional(),
  platform: z.string().max(32).optional(),
  pushToken: z.string().max(512).optional(),
  appVersion: z.string().max(32).optional(),
};

/** POST /api/mobile/partner/login/verify  { challengeId, code } — second step of a sign-in on a new phone. */
export async function handleLoginVerify(request: Request): Promise<Response> {
  const b = await body(request, z.object({ challengeId: z.string().min(8).max(80), code: z.string().min(4).max(12) }).strict());
  if (!b) return bad();
  const r = await finishLoginChallenge(b.challengeId, b.code);
  if (!r.ok) return jsonError(r.code, r.message, r.httpStatus);
  const d = r.data.device;
  return issuePartnerSession(request, r.data.userId, d['deviceKey'] ? { deviceKey: d['deviceKey'], platform: d['platform'], pushToken: d['pushToken'], appVersion: d['appVersion'] } : undefined);
}

/** POST /api/mobile/partner/login/resend  { challengeId } */
export async function handleLoginResend(request: Request): Promise<Response> {
  const b = await body(request, z.object({ challengeId: z.string().min(8).max(80) }).strict());
  if (!b) return bad();
  const r = await resendLoginChallenge(b.challengeId);
  return r.ok ? jsonOk(r.data) : jsonError(r.code, r.message, r.httpStatus);
}

/** POST /api/mobile/partner/logout  { otpToken } — signs out everywhere; every phone must verify again at its next sign-in. */
export async function handlePartnerLogout(request: Request): Promise<Response> {
  const auth = await requirePartnerUser(request);
  if (!auth.ok) return auth.response;
  const b = await body(request, z.object({ otpToken: z.string().max(200).optional() }).strict());
  if (!b) return bad();
  const denied = await spendGrant(auth.userId, 'LOGOUT', b.otpToken);
  if (denied) return jsonError(denied.code, denied.message, denied.httpStatus);
  await logoutAllForUser(auth.userId);
  await untrustAllDevices(auth.userId);
  return jsonOk({ message: 'Logged out successfully' });
}
