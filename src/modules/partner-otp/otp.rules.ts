/** Pure rules for the partner action OTP: purposes, wording and limits. */

export const OTP_PURPOSES = [
  'LOGIN',
  'LOGOUT',
  'PAYOUT_ACCOUNT_ADD',
  'PAYOUT_ACCOUNT_CHANGE',
  'PAYOUT_AUTO',
] as const;
export type OtpPurpose = (typeof OTP_PURPOSES)[number];

/** Purposes a signed-in partner may ask for. LOGIN happens before there is a session. */
export const SIGNED_IN_PURPOSES = OTP_PURPOSES.filter((p) => p !== 'LOGIN') as Exclude<OtpPurpose, 'LOGIN'>[];

export const OTP = {
  codeTtlSeconds: 5 * 60,
  grantTtlSeconds: 10 * 60,
  cooldownSeconds: 60,
  maxSendsPerHour: 8,
  maxAttempts: 5,
} as const;

const ACTION_WORDS: Record<OtpPurpose, string> = {
  LOGIN: 'sign in',
  LOGOUT: 'sign out',
  PAYOUT_ACCOUNT_ADD: 'adding a payout account',
  PAYOUT_ACCOUNT_CHANGE: 'changing a payout account',
  PAYOUT_AUTO: 'changing automatic payout',
};

/** ASCII only, so every gateway delivers it unchanged. */
export function otpSmsText(purpose: OtpPurpose, code: string): string {
  return `Prani Doctor Partner: your code for ${ACTION_WORDS[purpose]} is ${code}. Valid ${OTP.codeTtlSeconds / 60} min. Never share it with anyone.`;
}

/** `8801712345678` → `০১৭•••••৫৬৭৮`-style hint without the middle digits. */
export function phoneHint(phone: string): string {
  const d = phone.replace(/\D/g, '');
  if (d.length < 6) return '****';
  return `${d.slice(0, d.startsWith('880') ? 5 : 3)}•••••${d.slice(-3)}`;
}

export function isOtpPurpose(v: unknown): v is OtpPurpose {
  return typeof v === 'string' && (OTP_PURPOSES as readonly string[]).includes(v);
}

/** Six digits, nothing else (Bengali digits are turned into ordinary ones first). */
export function cleanCode(raw: string): string | null {
  const ascii = raw.replace(/[০-৯]/g, (c) => String('০১২৩৪৫৬৭৮৯'.indexOf(c))).replace(/\s/g, '');
  return /^\d{6}$/.test(ascii) ? ascii : null;
}
