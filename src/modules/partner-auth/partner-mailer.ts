/**
 * Transactional e-mail for partner auth (password reset).
 *
 *   EMAIL_PROVIDER=brevo    → Brevo REST API (BREVO_API_KEY, MAIL_FROM, MAIL_FROM_NAME)
 *   EMAIL_PROVIDER=console  → no network; message printed to the server terminal (dev only)
 *
 * Default: `console` outside production, `brevo` in production.
 */
export type MailResult = { ok: true } | { ok: false; reason: string };

export type MailMessage = {
  to: string;
  subject: string;
  html: string;
  /** Plain text echoed to the terminal in console mode. */
  text: string;
};

function provider(): 'brevo' | 'console' | 'dev-outbox' {
  const raw = process.env['EMAIL_PROVIDER']?.trim().toLowerCase();
  if (raw === 'brevo' || raw === 'console' || raw === 'dev-outbox') return raw;
  return process.env['NODE_ENV'] === 'production' ? 'brevo' : 'console';
}

export function getMailProviderStatus(): { provider: string; enabled: boolean; reason?: string } {
  const env = process.env['NODE_ENV']?.trim().toLowerCase();
  const current = provider();
  if (env !== 'development') return { provider: current, enabled: false, reason: `NODE_ENV is ${env || 'unset'}, not development` };
  if (current !== 'dev-outbox') return { provider: current, enabled: false, reason: `EMAIL_PROVIDER is ${current}, not dev-outbox` };
  return { provider: current, enabled: true };
}

export function isDevMailOutboxEnabled(): boolean {
  return getMailProviderStatus().enabled;
}

export async function sendPartnerMail(message: MailMessage): Promise<MailResult> {
  if (provider() === 'dev-outbox') {
    if (!isDevMailOutboxEnabled()) return { ok: false, reason: 'DEV_OUTBOX_DISABLED' };
    const { pushDevMail } = await import('./dev-mail-outbox.js');
    pushDevMail(message);
    console.info(`[partner-mail:DEV] queued to=${message.to} subject="${message.subject}"`);
    return { ok: true };
  }
  if (provider() === 'console') {
    if (process.env['NODE_ENV'] === 'development') {
      // Local-only delivery fallback for invite links and OTPs.
      console.info(`[partner-mail:DEV] to=${message.to} subject="${message.subject}"\\n${message.text}`);
      return { ok: true };
    }
    console.warn('[partner-mail] console delivery is disabled outside development');
    return { ok: false, reason: 'DEV_MAIL_DISABLED' };
  }

  const apiKey = process.env['BREVO_API_KEY']?.trim();
  const fromEmail = process.env['MAIL_FROM']?.trim();
  const fromName = process.env['MAIL_FROM_NAME']?.trim() || 'Prani Doctor';
  if (!apiKey || !fromEmail) {
    console.error('[partner-mail] BREVO_API_KEY or MAIL_FROM missing');
    return { ok: false, reason: 'MAIL_NOT_CONFIGURED' };
  }

  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: fromName, email: fromEmail }, to: [{ email: message.to }], subject: message.subject, htmlContent: message.html }),
    });
    if (!res.ok) {
      console.error(`[partner-mail] Brevo rejected the request (HTTP ${res.status})`);
      return { ok: false, reason: `BREVO_HTTP_${res.status}` };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'MAIL_FETCH_FAILED' };
  }
}

export function passwordResetMail(to: string, code: string, ttlMinutes: number): MailMessage {
  const text = `প্রাণী ডাক্তার পার্টনার: আপনার পাসওয়ার্ড রিসেট কোড ${code}। কোডটি ${ttlMinutes} মিনিট পর্যন্ত কার্যকর। আপনি অনুরোধ না করলে এটি উপেক্ষা করুন।`;
  const html =
    `<p>প্রাণী ডাক্তার পার্টনার</p>` +
    `<p>আপনার পাসওয়ার্ড রিসেট কোড: <strong style="font-size:20px">${code}</strong></p>` +
    `<p>কোডটি ${ttlMinutes} মিনিট পর্যন্ত কার্যকর। আপনি অনুরোধ না করলে এটি উপেক্ষা করুন।</p>`;
  return { to, subject: 'পাসওয়ার্ড রিসেট কোড', html, text };
}
