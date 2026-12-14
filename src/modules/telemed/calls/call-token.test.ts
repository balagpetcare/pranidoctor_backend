import { describe, expect, it } from 'vitest';

import { createTelemedCallToken, telemedRoomName, verifyTelemedCallToken } from './call-token.js';

const cfg = { url: 'wss://rtc.example.test', apiKey: 'APItest', apiSecret: 'x'.repeat(40) };

describe('telemed call tokens', () => {
  it('derives an unguessable room name from the call id', () => {
    expect(telemedRoomName('ckx1y2z3a4b5c6d7e8f9g0h1')).toMatch(/^tc_[A-Za-z0-9]+$/);
    expect(() => telemedRoomName('abc')).toThrow(RangeError);
  });

  it('issues a token scoped to one room without data publishing', async () => {
    const room = telemedRoomName('ckx1y2z3a4b5c6d7e8f9g0h1');
    const now = Math.floor(Date.now() / 1000);
    const { token, expiresAt } = await createTelemedCallToken(cfg, {
      room,
      userId: 'user123',
      displayName: 'Dr. Test',
      ttlSeconds: 600,
      nowSeconds: now,
    });
    const p = await verifyTelemedCallToken(cfg, token);
    expect(p.sub).toBe('u_user123');
    expect(p.iss).toBe('APItest');
    expect((p as { video: Record<string, unknown> }).video).toEqual({
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
    });
    expect(expiresAt).toBe(now + 600);
  });

  it('rejects a token signed with another secret', async () => {
    const { token } = await createTelemedCallToken(cfg, {
      room: telemedRoomName('ckx1y2z3a4b5c6d7e8f9g0h1'),
      userId: 'u',
      displayName: 'n',
      ttlSeconds: 60,
    });
    await expect(verifyTelemedCallToken({ ...cfg, apiSecret: 'y'.repeat(40) }, token)).rejects.toThrow();
  });

  it('rejects malformed room names', async () => {
    await expect(
      createTelemedCallToken(cfg, { room: 'sr_other', userId: 'u', displayName: 'n', ttlSeconds: 60 }),
    ).rejects.toThrow(RangeError);
  });
});
