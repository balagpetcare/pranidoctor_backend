/**
 * LiveKit webhook verification. LiveKit sends a JWT in the Authorization header, signed with the API secret.
 * Its `sha256` claim is the base64 SHA-256 of the raw request body, so the body must be verified byte-for-byte.
 */
import { createHash } from 'node:crypto';
import { jwtVerify } from 'jose';

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookVerificationError';
  }
}

export type LiveKitWebhookEvent = {
  event: string;
  id?: string;
  createdAt?: number;
  room?: { name: string; sid?: string };
  participant?: { identity: string; name?: string; state?: string };
};

export async function verifyLiveKitWebhook(
  args: { rawBody: string; authorization: string | undefined; apiKey: string; apiSecret: string },
): Promise<LiveKitWebhookEvent> {
  const auth = args.authorization?.trim();
  if (!auth) throw new WebhookVerificationError('missing Authorization header');
  const token = auth.replace(/^Bearer\s+/i, '');
  let payload;
  try {
    ({ payload } = await jwtVerify(token, new TextEncoder().encode(args.apiSecret), { issuer: args.apiKey, algorithms: ['HS256'], requiredClaims: ['exp', 'sha256'] }));
  } catch {
    throw new WebhookVerificationError('invalid signature or issuer');
  }
  const expected = createHash('sha256').update(args.rawBody, 'utf8').digest('base64');
  if (payload.sha256 !== expected) throw new WebhookVerificationError('body hash mismatch');
  const body = JSON.parse(args.rawBody) as LiveKitWebhookEvent;
  if (!body || typeof body.event !== 'string' || typeof body.id !== 'string' || !body.id) throw new WebhookVerificationError('malformed event');
  return body;
}
