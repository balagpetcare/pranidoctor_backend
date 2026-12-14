/**
 * Monthly doctor payout planning (owner decision 2026-12-12: doctors are paid once a month through the EPS gateway).
 * Pure: builds the plan; execution happens through PaymentGatewayAdapter.disburse and is recorded only after confirmation.
 */

export type EarningRow = {
  earningId: string;
  doctorId: string;
  consultationId: string;
  amountPoisha: bigint;
  /** When the consultation was completed. */
  completedAt: Date;
  disputeWindowEndsAt: Date;
  hasOpenDispute: boolean;
  alreadyPaid: boolean;
};

export type PayoutLine = {
  doctorId: string;
  amountPoisha: bigint;
  earningIds: string[];
};

export type PayoutPlan = {
  periodStart: Date;
  periodEnd: Date;
  payouts: PayoutLine[];
  /** Doctors whose eligible total is below the minimum; carried to the next period, not lost. */
  carriedForward: { doctorId: string; amountPoisha: bigint }[];
  /** Earnings not eligible yet (dispute open, window still running, outside period). */
  excludedEarningIds: string[];
};

export function monthBounds(year: number, month1to12: number): { start: Date; end: Date } {
  if (!Number.isInteger(year) || month1to12 < 1 || month1to12 > 12) {
    throw new RangeError('Invalid year/month');
  }
  return {
    start: new Date(Date.UTC(year, month1to12 - 1, 1)),
    end: new Date(Date.UTC(year, month1to12, 1)),
  };
}

export function buildMonthlyPayoutPlan(args: {
  rows: readonly EarningRow[];
  year: number;
  month: number;
  minPayoutPoisha: bigint;
  now: Date;
}): PayoutPlan {
  const { start, end } = monthBounds(args.year, args.month);
  const byDoctor = new Map<string, { total: bigint; ids: string[] }>();
  const excluded: string[] = [];

  for (const r of args.rows) {
    if (r.alreadyPaid) continue;
    const inPeriod = r.completedAt >= start && r.completedAt < end;
    if (!inPeriod) continue;
    const eligible = !r.hasOpenDispute && args.now.getTime() >= r.disputeWindowEndsAt.getTime();
    if (!eligible) {
      excluded.push(r.earningId);
      continue;
    }
    const slot = byDoctor.get(r.doctorId) ?? { total: 0n, ids: [] };
    slot.total += r.amountPoisha;
    slot.ids.push(r.earningId);
    byDoctor.set(r.doctorId, slot);
  }

  const payouts: PayoutLine[] = [];
  const carriedForward: PayoutPlan['carriedForward'] = [];
  for (const [doctorId, { total, ids }] of byDoctor) {
    if (total >= args.minPayoutPoisha) {
      payouts.push({ doctorId, amountPoisha: total, earningIds: ids });
    } else {
      carriedForward.push({ doctorId, amountPoisha: total });
    }
  }
  payouts.sort((a, b) => a.doctorId.localeCompare(b.doctorId));
  return { periodStart: start, periodEnd: end, payouts, carriedForward, excludedEarningIds: excluded };
}
