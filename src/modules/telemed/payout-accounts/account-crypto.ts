/**
 * AES-256-GCM encryption for payout account numbers at rest.
 * Key: TELEMED_PAYOUT_ENC_KEY = base64 of 32 random bytes. Never logged, never committed.
 * Format stored: v1.<iv-b64>.<tag-b64>.<cipher-b64>
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export class PayoutCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayoutCryptoError';
  }
}

function loadKey(raw: string | undefined): Buffer {
  if (!raw) throw new PayoutCryptoError('TELEMED_PAYOUT_ENC_KEY is not set');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new PayoutCryptoError('TELEMED_PAYOUT_ENC_KEY must decode to 32 bytes');
  return key;
}

export function encryptAccountNumber(plain: string, rawKey: string | undefined): string {
  const key = loadKey(rawKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64')}.${tag.toString('base64')}.${enc.toString('base64')}`;
}

export function decryptAccountNumber(payload: string, rawKey: string | undefined): string {
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new PayoutCryptoError('Unsupported payload format');
  const key = loadKey(rawKey);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1]!, 'base64'));
  decipher.setAuthTag(Buffer.from(parts[2]!, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(parts[3]!, 'base64')), decipher.final()]).toString('utf8');
}
