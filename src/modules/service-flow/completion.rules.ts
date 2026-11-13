import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import { haversineKm, type LatLng } from './geo.rules.js';

export const MAX_OTP_ATTEMPTS = 5;

export function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * The code is derived (not random) so the customer's app can show it again after a restart while only a
 * hash is stored. `issuedAtMs` changes whenever a new code is issued.
 */
export function deriveOtp(requestId: string, issuedAtMs: number, secret: string): string {
  const h = createHmac('sha256', secret).update(`otp:${requestId}:${issuedAtMs}`).digest();
  return String(h.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}

export function hashOtp(otp: string, requestId: string, secret: string): string {
  return createHmac('sha256', secret).update(`${requestId}:${otp}`).digest('hex');
}

export function otpMatches(input: string, requestId: string, secret: string, storedHash: string | null): boolean {
  if (!storedHash || !/^\d{6}$/.test(input)) return false;
  const a = Buffer.from(hashOtp(input, requestId, secret), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export type TrailPoint = LatLng & { recordedAt: Date };
export type LocationVerdict = {
  verdict: 'MATCH' | 'NO_MATCH' | 'NO_DATA';
  nearestKm: number | null;
  pointsNear: number;
  pointsTotal: number;
};

/** Compares the provider's location trail with the customer's service pin. */
export function assessLocation(
  service: LatLng | null,
  trail: readonly TrailPoint[],
  radiusKm = 0.3,
): LocationVerdict {
  if (!service || trail.length === 0) return { verdict: 'NO_DATA', nearestKm: null, pointsNear: 0, pointsTotal: trail.length };
  let nearest = Infinity;
  let near = 0;
  for (const p of trail) {
    const d = haversineKm(service, p);
    if (d < nearest) nearest = d;
    if (d <= radiusKm) near++;
  }
  return {
    verdict: near > 0 ? 'MATCH' : 'NO_MATCH',
    nearestKm: Math.round(nearest * 1000) / 1000,
    pointsNear: near,
    pointsTotal: trail.length,
  };
}

export type ProofKind = 'HOME_PHOTO' | 'ANIMAL_PHOTO' | 'OTHER';

/** Money is not released without a place photo and a treated-animal photo. */
export function proofSufficient(kinds: readonly string[]): boolean {
  return kinds.includes('HOME_PHOTO') && kinds.includes('ANIMAL_PHOTO');
}

export type CompletionRoute =
  | { route: 'WAIT_FOR_OTP' }
  | { route: 'CUSTOMER_WAIVED' }
  | { route: 'ADMIN_REVIEW' }
  | { route: 'DISPUTE' };

/**
 * How an online-paid home service can be closed when no OTP was entered.
 * - customer waived → release without dispute
 * - both sides claim opposite things → dispute queue
 * - otherwise admin reviews evidence
 */
export function completionRoute(args: {
  otpEntered: boolean;
  customerWaived: boolean;
  providerClaimsDone: boolean;
  customerClaimsNotDone: boolean;
}): CompletionRoute {
  if (args.otpEntered) return { route: 'WAIT_FOR_OTP' };
  if (args.customerWaived) return { route: 'CUSTOMER_WAIVED' };
  if (args.providerClaimsDone && args.customerClaimsNotDone) return { route: 'DISPUTE' };
  return { route: 'ADMIN_REVIEW' };
}

export type AdminDecision = 'RELEASE_TO_PROVIDER' | 'REFUND_TO_CUSTOMER';

/** An admin may release money to the provider only with proof; refunds need no proof. */
export function canDecide(decision: AdminDecision, proofKinds: readonly string[]): { ok: true } | { ok: false; message: string } {
  if (decision === 'REFUND_TO_CUSTOMER') return { ok: true };
  return proofSufficient(proofKinds)
    ? { ok: true }
    : { ok: false, message: 'প্রমাণ (স্থানের ছবি ও প্রাণীর ছবি) ছাড়া ডাক্তারকে টাকা ছাড়া যাবে না।' };
}
