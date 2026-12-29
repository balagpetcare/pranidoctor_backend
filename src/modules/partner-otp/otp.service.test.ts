import { beforeEach, describe, expect, it, vi } from 'vitest';

const sms = vi.hoisted(() => ({ sent: [] as { phone: string; text: string }[], ok: true }));
vi.mock('../partner-auth/partner-sms.js', () => ({
  sendPartnerSms: vi.fn(async (phone: string, text: string) => {
    if (!sms.ok) return { ok: false, reason: 'DOWN' };
    sms.sent.push({ phone, text });
    return { ok: true };
  }),
}));
vi.mock('../auth/tokens/mobile-jwt.js', () => ({ getMobileJwtSecret: () => 'test-secret-test-secret-test-secret' }));
vi.mock('../../shared/database/prisma.js', () => ({ getPrisma: () => ({}) }));

import { createMemoryOtpKv } from './otp.store.js';
import { checkCode, sendCode, spendGrant } from './otp.service.js';

const lastCode = () => /is (\d{6})\./.exec(sms.sent.at(-1)?.text ?? '')?.[1] ?? '';

describe('partner otp service', () => {
  let kv = createMemoryOtpKv();
  beforeEach(() => {
    kv = createMemoryOtpKv();
    sms.sent.length = 0;
    sms.ok = true;
  });
  const send = (subject = 'u1:LOGOUT') => sendCode({ subject, throttleBy: 'u1', phone: '8801712345678', purpose: 'LOGOUT', kv });

  it('sends a code and accepts it once', async () => {
    const r = await send();
    expect(r.ok).toBe(true);
    expect(sms.sent).toHaveLength(1);
    expect((await checkCode('u1:LOGOUT', lastCode(), kv)).ok).toBe(true);
    const again = await checkCode('u1:LOGOUT', lastCode(), kv);
    expect(again.ok).toBe(false);
  });

  it('rejects a wrong code and stops after five tries, even for the right code', async () => {
    await send();
    const right = lastCode();
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await checkCode('u1:LOGOUT', wrong, kv)).ok).toBe(false);
    const locked = await checkCode('u1:LOGOUT', right, kv);
    expect(locked).toMatchObject({ ok: false, code: 'OTP_TOO_MANY_ATTEMPTS' });
  });

  it('makes the partner wait before asking again', async () => {
    await send();
    expect(await send()).toMatchObject({ ok: false, httpStatus: 429, code: 'OTP_TOO_SOON' });
    expect(sms.sent).toHaveLength(1);
  });

  it('limits how many codes one account can ask for in an hour', async () => {
    const codes: string[] = [];
    for (let i = 0; i < 8; i++) {
      const r = await send(`u1:P${i}`);
      expect(r.ok).toBe(true);
      codes.push(lastCode());
    }
    expect(await send('u1:P9')).toMatchObject({ ok: false, code: 'OTP_TOO_MANY_SENDS' });
  });

  it('forgets the code when the SMS could not be sent', async () => {
    sms.ok = false;
    expect(await send()).toMatchObject({ ok: false, code: 'OTP_DELIVERY_FAILED' });
    sms.ok = true;
    expect((await send()).ok).toBe(true);
  });

  it('answers 503 when there is no safe store', async () => {
    expect(await sendCode({ subject: 's', throttleBy: 'u', phone: '8801712345678', purpose: 'LOGIN', kv: null })).toMatchObject({ ok: false, httpStatus: 503 });
  });

  it('spends a grant once, only for the same account and purpose', async () => {
    await kv.set('grant:' + (await import('node:crypto')).createHash('sha256').update('tok').digest('hex'), 'u1:PAYOUT_AUTO', 600);
    expect(await spendGrant('u2', 'PAYOUT_AUTO', 'tok', kv)).toMatchObject({ ok: false, code: 'OTP_REQUIRED' });
    // a wrong try already spent it
    expect(await spendGrant('u1', 'PAYOUT_AUTO', 'tok', kv)).toMatchObject({ ok: false, code: 'OTP_REQUIRED' });
  });

  it('accepts a right grant once and then refuses it', async () => {
    const { createHash } = await import('node:crypto');
    const key = 'grant:' + createHash('sha256').update('tok2').digest('hex');
    await kv.set(key, 'u1:LOGOUT', 600);
    expect(await spendGrant('u1', 'LOGOUT', 'tok2', kv)).toBeNull();
    expect(await spendGrant('u1', 'LOGOUT', 'tok2', kv)).toMatchObject({ ok: false });
    expect(await spendGrant('u1', 'LOGOUT', undefined, kv)).toMatchObject({ ok: false, code: 'OTP_REQUIRED' });
  });
});
