import { jwtVerify } from 'jose';
import { describe, expect, it } from 'vitest';

import { createCallToken, readCallConfig, roomNameFor } from './partner-call.service.js';

describe('call token', () => {
  it('reads config only when all three vars exist', () => {
    expect(readCallConfig({ LIVEKIT_URL: 'wss://x' } as NodeJS.ProcessEnv)).toBeNull();
    expect(
      readCallConfig({ LIVEKIT_URL: 'wss://x', LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' } as NodeJS.ProcessEnv),
    ).not.toBeNull();
  });
  it('signs a verifiable token with the room grant', async () => {
    const cfg = { url: 'wss://x', apiKey: 'key1', apiSecret: 'a'.repeat(32) };
    const token = await createCallToken(cfg, { room: roomNameFor('abc'), identity: 'u1', name: 'ডা. করিম' });
    const { payload } = await jwtVerify(token, new TextEncoder().encode(cfg.apiSecret), { issuer: 'key1' });
    expect(payload.sub).toBe('u1');
    expect((payload as { video?: { room?: string } }).video?.room).toBe('sr_abc');
  });
});
