import { createHash } from 'node:crypto';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { verifyLiveKitWebhook, WebhookVerificationError } from './livekit-webhook.js';

const apiKey = 'test-key';
const apiSecret = 'test-secret-with-at-least-thirty-two-characters';
async function sign(raw: string, expiration = true) {
  const jwt = new SignJWT({ sha256: createHash('sha256').update(raw).digest('base64') })
    .setProtectedHeader({ alg: 'HS256' }).setIssuer(apiKey);
  if (expiration) jwt.setExpirationTime('2m');
  return jwt.sign(new TextEncoder().encode(apiSecret));
}
describe('LiveKit webhook verification', () => {
  it('accepts a signed event with the matching body', async () => {
    const rawBody = JSON.stringify({ id: 'EV_test', event: 'participant_joined' });
    expect(await verifyLiveKitWebhook({ rawBody, authorization: await sign(rawBody), apiKey, apiSecret }))
      .toMatchObject({ id: 'EV_test' });
  });
  it('rejects changed bodies, missing expiration and missing event IDs', async () => {
    const rawBody = JSON.stringify({ id: 'EV_test', event: 'participant_joined' });
    const authorization = await sign(rawBody);
    await expect(verifyLiveKitWebhook({ rawBody: rawBody + ' ', authorization, apiKey, apiSecret }))
      .rejects.toBeInstanceOf(WebhookVerificationError);
    await expect(verifyLiveKitWebhook({ rawBody, authorization: await sign(rawBody, false), apiKey, apiSecret }))
      .rejects.toBeInstanceOf(WebhookVerificationError);
    const missing = JSON.stringify({ event: 'participant_joined' });
    await expect(verifyLiveKitWebhook({ rawBody: missing, authorization: await sign(missing), apiKey, apiSecret }))
      .rejects.toBeInstanceOf(WebhookVerificationError);
  });
});
