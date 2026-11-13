import { distanceBand } from './geo.rules.js';

export type Candidate = {
  providerId: string;
  /** Toggle on and fresh heartbeat. */
  active: boolean;
  /** Toggle on (can still get a push) — "offline" label in the list when not active. */
  reachable: boolean;
  busy: boolean;
  distanceKm: number | null;
  covers: boolean;
};

export type RankedCandidate = Candidate & { band: number | null; label: 'ONLINE' | 'OFFLINE' };

/**
 * EMERGENCY_CALL: only providers active right now and not busy.
 * EMERGENCY_HOME: active providers first (nearest first); only when none exist, reachable-but-not-active ones.
 * Providers whose toggle is off are never returned.
 */
export function rankEmergency(
  kind: 'CALL' | 'HOME',
  all: readonly Candidate[],
  radiiKm: readonly number[],
): RankedCandidate[] {
  const maxR = Math.max(...radiiKm);
  const usable = all.filter((c) => c.reachable && !c.busy);
  const within = (c: Candidate): boolean => kind === 'CALL' || (c.covers && c.distanceKm !== null && c.distanceKm <= maxR);
  const byDistance = (a: Candidate, b: Candidate): number => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
  const shape = (c: Candidate, label: 'ONLINE' | 'OFFLINE'): RankedCandidate => ({
    ...c,
    band: c.distanceKm === null ? null : distanceBand(c.distanceKm, radiiKm),
    label,
  });
  const active = usable.filter((c) => c.active && within(c)).sort(byDistance);
  if (kind === 'CALL') return active.map((c) => shape(c, 'ONLINE'));
  if (active.length > 0) return active.map((c) => shape(c, 'ONLINE'));
  return usable.filter((c) => !c.active && within(c)).sort(byDistance).map((c) => shape(c, 'OFFLINE'));
}

export type EmergencyOutcome =
  | 'CONFIRMED'
  | 'EXPIRED_REFUND'
  | 'REJECTED_REFUND'
  | 'CUSTOMER_CANCELLED_NO_REFUND'
  | 'CUSTOMER_CANCELLED_UNPAID';

/** Money outcome of cancelling/expiring an emergency request. */
export function cancellationRefund(args: {
  paidBdt: number;
  by: 'CUSTOMER' | 'PROVIDER' | 'SYSTEM';
}): { refundBdt: number; outcome: EmergencyOutcome } {
  if (args.paidBdt <= 0) return { refundBdt: 0, outcome: 'CUSTOMER_CANCELLED_UNPAID' };
  if (args.by === 'CUSTOMER') return { refundBdt: 0, outcome: 'CUSTOMER_CANCELLED_NO_REFUND' };
  return { refundBdt: args.paidBdt, outcome: args.by === 'PROVIDER' ? 'REJECTED_REFUND' : 'EXPIRED_REFUND' };
}
