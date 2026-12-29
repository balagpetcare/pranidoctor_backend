import { describe, expect, it } from 'vitest';

import {
  PRESCRIPTION_QR_PREFIX,
  VerifyRateLimiter,
  isWellFormedDoctorPublicId,
  isWellFormedToken,
  newDoctorPublicId,
  newVerifyToken,
  parseQrPayload,
  qrPayloadFor,
} from './prescription-verify.js';

describe('prescription QR payload', () => {
  it('round-trips a token and carries nothing else', () => {
    const token = newVerifyToken();
    const payload = qrPayloadFor(token);
    expect(payload).toBe(`${PRESCRIPTION_QR_PREFIX}:V1:${token}`);
    expect(parseQrPayload(payload)).toBe(token);
    // The code is printed on paper, so it must not contain anything the database keys on or any
    // patient detail: three colon-separated fields, and the token is the only variable one.
    expect(payload.split(':')).toHaveLength(3);
  });

  it('rejects anything this app did not print', () => {
    expect(parseQrPayload('')).toBeNull();
    expect(parseQrPayload('RX-261222-68614C')).toBeNull();
    expect(parseQrPayload('https://pranidoctor.com/rx/RX-261222-68614C')).toBeNull();
    expect(parseQrPayload('PRANIDOCTOR:V1:short')).toBeNull();
    expect(parseQrPayload('PRANIDOCTOR:V2:abcdefghijklmnopqrstuv')).toBeNull();
    expect(parseQrPayload('OTHER:V1:abcdefghijklmnopqrstuv')).toBeNull();
    expect(parseQrPayload(`PRANIDOCTOR:V1:${newVerifyToken()}:extra`)).toBeNull();
  });

  it('issues tokens long enough to be unguessable', () => {
    const token = newVerifyToken();
    expect(isWellFormedToken(token)).toBe(true);
    expect(token.length).toBe(32);
    expect(new Set(Array.from({ length: 50 }, () => newVerifyToken())).size).toBe(50);
  });
});

describe('doctor public ID', () => {
  it('is readable and never an internal cuid', () => {
    const id = newDoctorPublicId();
    expect(isWellFormedDoctorPublicId(id)).toBe(true);
    expect(id).toMatch(/^PD-D-[0-9A-HJKMNP-TV-Z]{6}$/);
    // Crockford base32 leaves out I, L, O and U so a printed code can be typed back without a guess.
    expect(id.slice(5)).not.toMatch(/[ILOU]/);
  });

  it('rejects a cuid and a hand-mangled code', () => {
    expect(isWellFormedDoctorPublicId('cmxydoa06000lpk8osfcuyub3')).toBe(false);
    expect(isWellFormedDoctorPublicId('PD-D-abc123')).toBe(false);
    expect(isWellFormedDoctorPublicId('PD-D-7K3M9')).toBe(false);
  });
});

describe('verify rate limiter', () => {
  it('allows the burst, refuses the overflow and says when to retry', () => {
    let now = 1_000_000;
    const limiter = new VerifyRateLimiter(3, 60_000, () => now);
    expect(limiter.take('u1').allowed).toBe(true);
    expect(limiter.take('u1').allowed).toBe(true);
    expect(limiter.take('u1').allowed).toBe(true);
    const refused = limiter.take('u1');
    expect(refused).toEqual({ allowed: false, retryAfterSeconds: 60 });
    // A second account has its own window.
    expect(limiter.take('u2').allowed).toBe(true);
    // The window closes on time.
    now += 60_000;
    expect(limiter.take('u1').allowed).toBe(true);
  });

  it('counts each account separately and never leaks the count', () => {
    const limiter = new VerifyRateLimiter(1, 60_000, () => 5_000);
    expect(limiter.take('a').allowed).toBe(true);
    const second = limiter.take('a');
    expect(second.allowed).toBe(false);
    expect(second).not.toHaveProperty('count');
    expect(limiter.take('b').allowed).toBe(true);
  });
});
