/**
 * Prescription verification (R10): the QR payload codec, the identifiers it carries, and the request
 * throttle in front of the lookup.
 *
 * Everything here is pure or self-contained on purpose — the QR format is a contract with the mobile
 * package (`packages/telemed_mobile/lib/prescription_verify.dart` builds the same string), so it is
 * tested without a database.
 */
import { randomBytes } from 'node:crypto';

/**
 * What the printed QR encodes: a fixed prefix, a format version, then the opaque token.
 *
 * Nothing else goes in. The prescription number printed under the code is for a human reading the
 * sheet; the code itself must not carry the row id, the patient, the animal or any medicine, because
 * the sheet is handed to the owner and photographed.
 */
export const PRESCRIPTION_QR_PREFIX = 'PRANIDOCTOR';
export const PRESCRIPTION_QR_VERSION = 'V1';

/** Reads the token out of a scanned payload. Returns null for anything this app did not print. */
export function parseQrPayload(raw: string): string | null {
  const text = raw.trim();
  const parts = text.split(':');
  if (parts.length !== 3) return null;
  const [prefix, version, token] = parts as [string, string, string];
  if (prefix !== PRESCRIPTION_QR_PREFIX || version !== PRESCRIPTION_QR_VERSION) return null;
  return isWellFormedToken(token) ? token : null;
}

/** Builds the payload for a token. */
export function qrPayloadFor(token: string): string {
  return `${PRESCRIPTION_QR_PREFIX}:${PRESCRIPTION_QR_VERSION}:${token}`;
}

/**
 * Crockford base32: no I, L, O or U, so a doctor ID read off a printed sheet and typed by hand has
 * no ambiguous characters. 32 symbols over 6 characters is 30 bits, and the unique index is the
 * authority on collisions.
 */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function crockford(value: number, count: number): string {
  let rest = value;
  let out = '';
  for (let i = 0; i < count; i++) {
    out += CROCKFORD[rest % 32]!;
    rest = Math.floor(rest / 32);
  }
  return out;
}

/** 24 bytes base64url: 32 characters, used as the opaque QR token. */
export function newVerifyToken(): string {
  return randomBytes(24).toString('base64url');
}

export function isWellFormedToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{16,40}$/.test(token);
}

/** "PD-D-7K3M9Q" — the doctor ID printed on the sheet and shown when a prescription is scanned. */
export function newDoctorPublicId(): string {
  const bytes = randomBytes(4).readUInt32BE(0);
  return `PD-D-${crockford(bytes, 6)}`;
}

export function isWellFormedDoctorPublicId(value: string): boolean {
  return /^PD-D-[0-9A-HJKMNP-TV-Z]{6}$/.test(value);
}

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * A per-user fixed-window counter.
 *
 * Deliberately in-process and dependency-free: the point of the limit is that a logged-in account
 * cannot walk the prescription numbers, and that must hold even when Redis is the thing that is down.
 * One instance per process; a restart resets the window, which is acceptable for a read-only lookup
 * that never returns clinical data.
 */
export class VerifyRateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number = 20,
    private readonly windowMs: number = 5 * 60_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  take(key: string): RateLimitDecision {
    const now = this.now();
    this.prune(now);
    const current = this.windows.get(key);
    if (!current || current.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true };
    }
    if (current.count >= this.limit) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)) };
    }
    current.count += 1;
    return { allowed: true };
  }

  /** Drops finished windows so a long-lived process does not accumulate one entry per user. */
  private prune(now: number): void {
    if (this.windows.size < 5_000) return;
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}
