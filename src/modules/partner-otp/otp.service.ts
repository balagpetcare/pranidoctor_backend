import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

import { getPrisma } from '../../shared/database/prisma.js';
import { getMobileJwtSecret } from '../auth/tokens/mobile-jwt.js';
import { sendPartnerSms } from '../partner-auth/partner-sms.js';
import { fail, type FlowResult } from '../service-flow/result.js';

import { cleanCode, OTP, otpSmsText, phoneHint, type OtpPurpose } from './otp.rules.js';
import { getOtpKv, type OtpKv } from './otp.store.js';

export const OTP_MSG = {
  unavailable: 'এই মুহূর্তে কোড পাঠানো যাচ্ছে না। কিছুক্ষণ পরে আবার চেষ্টা করুন।',
  noPhone: 'আপনার অ্যাকাউন্টে মোবাইল নম্বর নেই। প্রোফাইলে নম্বর যোগ করুন।',
  tooSoon: 'কিছুক্ষণ পরে আবার কোড চাইতে পারবেন।',
  tooMany: 'অনেকবার কোড চাওয়া হয়েছে। এক ঘণ্টা পরে আবার চেষ্টা করুন।',
  wrong: 'কোডটি ভুল বা মেয়াদ শেষ হয়ে গেছে।',
  tooManyAttempts: 'অনেকবার ভুল কোড দেওয়া হয়েছে। নতুন কোড চেয়ে নিন।',
  needCode: 'এই কাজের জন্য মোবাইলে পাঠানো কোড যাচাই করতে হবে।',
} as const;

type Stored = { hash: string; payload?: unknown };
export type Sent = { phoneHint: string; expiresInSeconds: number; resendAfterSeconds: number };

function hmac(subject: string, code: string): string | null {
  const secret = getMobileJwtSecret();
  return secret ? createHmac('sha256', secret).update(`${subject}:${code}`).digest('hex') : null;
}
function same(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Sends a six-digit code by SMS and remembers its hash under `subject`.
 * `throttleBy` is the account the limits count against.
 */
export async function sendCode(args: {
  subject: string;
  throttleBy: string;
  phone: string;
  purpose: OtpPurpose;
  payload?: unknown;
  kv?: OtpKv | null;
}): Promise<FlowResult<Sent>> {
  const kv = args.kv === undefined ? getOtpKv() : args.kv;
  if (!kv || !getMobileJwtSecret()) return fail(503, 'OTP_UNAVAILABLE', OTP_MSG.unavailable);

  if (!(await kv.claim(`cd:${args.subject}`, OTP.cooldownSeconds))) return fail(429, 'OTP_TOO_SOON', OTP_MSG.tooSoon);
  if ((await kv.incr(`sends:${args.throttleBy}`, 3600)) > OTP.maxSendsPerHour) return fail(429, 'OTP_TOO_MANY_SENDS', OTP_MSG.tooMany);

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const hash = hmac(args.subject, code);
  if (!hash) return fail(503, 'OTP_UNAVAILABLE', OTP_MSG.unavailable);
  const stored: Stored = { hash, payload: args.payload };
  await kv.set(`code:${args.subject}`, JSON.stringify(stored), OTP.codeTtlSeconds);
  await kv.del(`tries:${args.subject}`);

  const sent = await sendPartnerSms(args.phone, otpSmsText(args.purpose, code));
  if (!sent.ok) {
    await kv.del(`code:${args.subject}`, `cd:${args.subject}`);
    console.error(`[partner-otp] delivery failed: ${sent.reason}`);
    return fail(503, 'OTP_DELIVERY_FAILED', OTP_MSG.unavailable);
  }
  return { ok: true, data: { phoneHint: phoneHint(args.phone), expiresInSeconds: OTP.codeTtlSeconds, resendAfterSeconds: OTP.cooldownSeconds } };
}

/** Checks a code. A right code is spent; a wrong one counts toward the attempt limit. */
export async function checkCode(subject: string, rawCode: string, kv: OtpKv | null = getOtpKv()): Promise<FlowResult<{ payload: unknown }>> {
  if (!kv) return fail(503, 'OTP_UNAVAILABLE', OTP_MSG.unavailable);
  const code = cleanCode(rawCode);
  const raw = await kv.get(`code:${subject}`);
  if (!code || !raw) return fail(400, 'OTP_INVALID', OTP_MSG.wrong);
  if ((await kv.incr(`tries:${subject}`, OTP.codeTtlSeconds)) > OTP.maxAttempts) {
    await kv.del(`code:${subject}`);
    return fail(429, 'OTP_TOO_MANY_ATTEMPTS', OTP_MSG.tooManyAttempts);
  }
  let stored: Stored;
  try {
    stored = JSON.parse(raw) as Stored;
  } catch {
    return fail(400, 'OTP_INVALID', OTP_MSG.wrong);
  }
  const given = hmac(subject, code);
  if (!given || typeof stored.hash !== 'string' || !same(given, stored.hash)) return fail(400, 'OTP_INVALID', OTP_MSG.wrong);
  await kv.del(`code:${subject}`, `tries:${subject}`);
  return { ok: true, data: { payload: stored.payload } };
}

// ───────────── Signed-in actions: code → one-use grant → the action ─────────────

const subjectOf = (userId: string, purpose: OtpPurpose) => `${userId}:${purpose}`;

async function phoneOf(userId: string): Promise<string | null> {
  const u = await getPrisma().user.findUnique({ where: { id: userId }, select: { phone: true } });
  return u?.phone?.trim() || null;
}

export async function requestActionOtp(userId: string, purpose: OtpPurpose): Promise<FlowResult<Sent>> {
  const phone = await phoneOf(userId);
  if (!phone) return fail(422, 'PHONE_REQUIRED', OTP_MSG.noPhone);
  return sendCode({ subject: subjectOf(userId, purpose), throttleBy: userId, phone, purpose });
}

/** A right code returns a grant the action endpoint will accept once, for this account and purpose only. */
export async function verifyActionOtp(userId: string, purpose: OtpPurpose, code: string): Promise<FlowResult<{ grant: string; expiresInSeconds: number }>> {
  const checked = await checkCode(subjectOf(userId, purpose), code);
  if (!checked.ok) return checked;
  const kv = getOtpKv();
  if (!kv) return fail(503, 'OTP_UNAVAILABLE', OTP_MSG.unavailable);
  const grant = randomBytes(24).toString('hex');
  await kv.set(`grant:${sha(grant)}`, subjectOf(userId, purpose), OTP.grantTtlSeconds);
  return { ok: true, data: { grant, expiresInSeconds: OTP.grantTtlSeconds } };
}

/** Spends a grant. Answers null when it is good, otherwise the error to send back. */
export async function spendGrant(userId: string, purpose: OtpPurpose, grant: string | undefined, kv: OtpKv | null = getOtpKv()): Promise<FlowResult<never> | null> {
  if (!kv) return fail(503, 'OTP_UNAVAILABLE', OTP_MSG.unavailable);
  if (!grant) return fail(403, 'OTP_REQUIRED', OTP_MSG.needCode);
  const value = await kv.take(`grant:${sha(grant)}`);
  return value === subjectOf(userId, purpose) ? null : fail(403, 'OTP_REQUIRED', OTP_MSG.needCode);
}

// ───────────── Sign-in on a device we do not know ─────────────

export type LoginChallenge = { userId: string; device: Record<string, string | undefined> };

/** Trusted means this phone signed in before and has not signed out since. */
export async function isTrustedDevice(userId: string, deviceKey: string | undefined): Promise<boolean> {
  if (!deviceKey?.trim()) return false;
  const row = await getPrisma().userDevice.findUnique({ where: { userId_deviceKey: { userId, deviceKey: deviceKey.trim() } }, select: { revokedAt: true } });
  return !!row && row.revokedAt === null;
}

export async function startLoginChallenge(userId: string, phone: string, device: LoginChallenge['device']): Promise<FlowResult<Sent & { challengeId: string }>> {
  const challengeId = randomBytes(18).toString('hex');
  const kv = getOtpKv();
  if (!kv) return fail(503, 'OTP_UNAVAILABLE', OTP_MSG.unavailable);
  const meta: LoginChallenge = { userId, device };
  await kv.set(`login:${challengeId}`, JSON.stringify(meta), OTP.grantTtlSeconds);
  const sent = await sendCode({ subject: `login:${challengeId}`, throttleBy: userId, phone, purpose: 'LOGIN', kv });
  if (!sent.ok) {
    await kv.del(`login:${challengeId}`);
    return sent;
  }
  return { ok: true, data: { ...sent.data, challengeId } };
}

async function loadChallenge(challengeId: string, kv: OtpKv): Promise<LoginChallenge | null> {
  const raw = await kv.get(`login:${challengeId}`);
  try {
    return raw ? (JSON.parse(raw) as LoginChallenge) : null;
  } catch {
    return null;
  }
}

export async function resendLoginChallenge(challengeId: string): Promise<FlowResult<Sent>> {
  const kv = getOtpKv();
  if (!kv) return fail(503, 'OTP_UNAVAILABLE', OTP_MSG.unavailable);
  const meta = await loadChallenge(challengeId, kv);
  if (!meta) return fail(400, 'OTP_INVALID', OTP_MSG.wrong);
  const phone = await phoneOf(meta.userId);
  if (!phone) return fail(422, 'PHONE_REQUIRED', OTP_MSG.noPhone);
  return sendCode({ subject: `login:${challengeId}`, throttleBy: meta.userId, phone, purpose: 'LOGIN', kv });
}

export async function finishLoginChallenge(challengeId: string, code: string): Promise<FlowResult<LoginChallenge>> {
  const kv = getOtpKv();
  if (!kv) return fail(503, 'OTP_UNAVAILABLE', OTP_MSG.unavailable);
  const meta = await loadChallenge(challengeId, kv);
  if (!meta) return fail(400, 'OTP_INVALID', OTP_MSG.wrong);
  const checked = await checkCode(`login:${challengeId}`, code, kv);
  if (!checked.ok) return checked;
  await kv.del(`login:${challengeId}`);
  return { ok: true, data: meta };
}

/** After an OTP-checked sign-out every phone of this partner must prove itself again at the next sign-in. */
export async function untrustAllDevices(userId: string): Promise<void> {
  await getPrisma().userDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}
