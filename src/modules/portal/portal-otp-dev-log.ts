/**
 * In-memory log of the OTP codes the portal mails out, for the admin debug panel.
 *
 * The portal code is generated server-side, hashed into `OrgLoginChallenge` and mailed; nothing else keeps the
 * plaintext. When delivery goes through the terminal (`EMAIL_PROVIDER=console`) or the dev outbox, the code is
 * recoverable in principle but not in one place, per channel and per purpose. This ring buffer puts every send in one
 * list so an operator debugging "the code never arrived" can read it without grepping the terminal.
 *
 * Plaintext and the full address are only returned outside a production build. In production the admin panel still sees
 * that a send happened, when it expires and whether the mail was accepted — enough to diagnose, not enough to sign in.
 */
const MAX_ENTRIES = 100;

export type PortalOtpPurpose = 'LOGIN' | 'STEP_UP';

type Stored = {
  id: string;
  createdAtIso: string;
  emailNormalized: string;
  emailMasked: string;
  purpose: PortalOtpPurpose;
  otpPlain: string;
  expiresAtIso: string;
  mailOk: boolean;
  ipAddress: string | null;
};

const entries: Stored[] = [];

function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '****';
  const local = email.slice(0, at);
  const domain = email.slice(at);
  if (local.length <= 2) return `${local[0] ?? '*'}***${domain}`;
  return `${local.slice(0, 2)}***${domain}`;
}

/** True only where a plaintext code may leave the server at all. */
export function shouldExposePortalOtpPlaintext(): boolean {
  return process.env['NODE_ENV'] !== 'production';
}

export function recordPortalOtpDevSend(params: {
  email: string;
  purpose: PortalOtpPurpose;
  plainCode: string;
  expiresAt: Date;
  mailOk: boolean;
  ipAddress: string | null;
}): void {
  const email = params.email.trim().toLowerCase();
  entries.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    createdAtIso: new Date().toISOString(),
    emailNormalized: email,
    emailMasked: maskEmail(email),
    purpose: params.purpose,
    otpPlain: params.plainCode,
    expiresAtIso: params.expiresAt.toISOString(),
    mailOk: params.mailOk,
    ipAddress: params.ipAddress,
  });
  while (entries.length > MAX_ENTRIES) entries.pop();
}

export type PortalOtpDevLogRow = Omit<Stored, 'otpPlain' | 'emailNormalized'> & {
  otpPlain: string | null;
  emailNormalized: string;
};

/** Snapshot for the admin API: strips the code unless this build is allowed to show it. */
export function getPortalOtpDevLogSnapshotForAdmin(): PortalOtpDevLogRow[] {
  const expose = shouldExposePortalOtpPlaintext();
  return entries.map((entry) => ({
    ...entry,
    otpPlain: expose ? entry.otpPlain : null,
    emailNormalized: expose ? entry.emailNormalized : entry.emailMasked,
  }));
}

/** Test hook: the ring is module state, so a suite that asserts on it needs a reset between cases. */
export function clearPortalOtpDevLog(): void {
  entries.length = 0;
}
