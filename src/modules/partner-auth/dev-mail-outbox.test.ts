import { afterEach, describe, expect, it } from 'vitest';
import { clearDevMail, listDevMail, pushDevMail } from './dev-mail-outbox.js';
import { isDevMailOutboxEnabled, sendPartnerMail } from './partner-mailer.js';

describe('development mail outbox', () => {
  afterEach(() => {
    clearDevMail();
    delete process.env.NODE_ENV;
    delete process.env.EMAIL_PROVIDER;
  });

  it('keeps a bounded memory-only ring buffer', () => {
    for (let i = 0; i < 55; i++) pushDevMail({ to: `${i}@local`, subject: 'x', text: 'x', html: 'x' });
    expect(listDevMail()).toHaveLength(50);
    expect(listDevMail()[0]?.to).toBe('54@local');
  });

  it('is enabled only for development dev-outbox', () => {
    process.env.NODE_ENV = 'development';
    process.env.EMAIL_PROVIDER = 'dev-outbox';
    expect(isDevMailOutboxEnabled()).toBe(true);
    process.env.NODE_ENV = 'staging';
    expect(isDevMailOutboxEnabled()).toBe(false);
  });

  it('does not store messages outside development', async () => {
    process.env.NODE_ENV = 'production';
    process.env.EMAIL_PROVIDER = 'dev-outbox';
    expect(isDevMailOutboxEnabled()).toBe(false);
    expect(await sendPartnerMail({ to: 'x@local', subject: 'x', text: 'x', html: 'x' })).toEqual({ ok: false, reason: 'DEV_OUTBOX_DISABLED' });
    expect(listDevMail()).toHaveLength(0);
  });
});
