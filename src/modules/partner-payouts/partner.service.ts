import { getPrisma } from '../../shared/database/prisma.js';
import { providersOfUser } from '../service-flow/provider.service.js';

import { nextPayoutPeriod, periodKeyOf, monthStart } from './payout.rules.js';
import { num, round2 } from './payout.shared.js';
import { getSettings } from './settings.service.js';

import type { Prisma } from '../../generated/prisma/index.js';

export type PayoutHistoryRow = {
  id: string;
  periodKey: string;
  amountBdt: number;
  status: string;
  method: string | null;
  last4: string | null;
  reference: string;
  paidAt: string | null;
  scheduledFor: string;
  failureReason: string | null;
};

export type PartnerPayoutSummary = {
  autoEnabled: boolean;
  minPayoutBdt: number;
  nextPayoutAt: string;
  nextPayoutPeriod: string;
  /** Settled and past this month's start: goes into the next batch. */
  payableBdt: number;
  /** Settled this month: goes the month after. */
  thisMonthBdt: number;
  /** Captured online but the service is not yet complete or the wait is not over. */
  pendingBdt: number;
  /** Under a dispute or an admin hold. */
  heldBdt: number;
  hasApprovedAccount: boolean;
  nextBreakdown: { grossBdt: number; platformFeeBdt: number; processingFeeBdt: number; netBdt: number; serviceCount: number };
  history: PayoutHistoryRow[];
};

function mineWhere(refs: { kind: string; providerId: string }[]): Prisma.ServiceRequestWhereInput {
  return { OR: refs.map((r) => (r.kind === 'DOCTOR' ? { assignedDoctorId: r.providerId } : { assignedTechnicianId: r.providerId })) };
}

export async function myPayoutSummary(userId: string, now: Date = new Date()): Promise<PartnerPayoutSummary | null> {
  const refs = (await providersOfUser(userId)).filter((r) => r.kind !== 'HEALTH_WORKER');
  if (refs.length === 0) return null;
  const prisma = getPrisma();
  const settings = await getSettings();
  const next = nextPayoutPeriod(now, settings.hourOfDay, new Set(settings.holidays));
  const cutoff = monthStart(periodKeyOf(next.scheduledFor));
  const mine = { serviceRequest: mineWhere(refs) };

  const [pref, taken, pending, settledAll, accounts, history] = await Promise.all([
    prisma.partnerPayoutPref.findUnique({ where: { userId } }),
    prisma.partnerPayoutItem.findMany({ where: { payout: { userId } }, select: { servicePaymentId: true } }),
    prisma.servicePayment.aggregate({ where: { ...mine, status: 'CAPTURED' }, _sum: { providerNetBdt: true } }),
    prisma.servicePayment.findMany({
      where: { ...mine, status: 'SETTLED' },
      select: { id: true, amountBdt: true, providerNetBdt: true, processingFeeBdt: true, platformFeeBdt: true, settledAt: true, serviceRequestId: true },
    }),
    prisma.partnerPayoutAccount.count({ where: { userId, status: 'APPROVED', removedAt: null } }),
    prisma.partnerPayout.findMany({ where: { userId, batch: { status: { not: 'DRAFT' } } }, include: { batch: true, account: { select: { method: true, last4: true } } }, orderBy: { createdAt: 'desc' }, take: 24 }),
  ]);
  const paid = new Set(taken.map((t) => t.servicePaymentId));
  const open = await prisma.serviceDispute.findMany({ where: { serviceRequestId: { in: settledAll.map((s) => s.serviceRequestId) }, status: 'OPEN' }, select: { serviceRequestId: true } });
  const disputed = new Set(open.map((d) => d.serviceRequestId));
  const waitMs = settings.waitHours * 3_600_000;

  let payable = 0, thisMonth = 0, held = 0;
  const b = { gross: 0, platform: 0, processing: 0, net: 0, count: 0 };
  for (const s of settledAll) {
    if (paid.has(s.id) || !s.settledAt) continue;
    const netv = num(s.providerNetBdt);
    if (disputed.has(s.serviceRequestId)) { held += netv; continue; }
    if (s.settledAt.getTime() >= cutoff.getTime()) { thisMonth += netv; continue; }
    if (s.settledAt.getTime() > next.scheduledFor.getTime() - waitMs) { thisMonth += netv; continue; }
    payable += netv;
    b.gross += num(s.amountBdt); b.platform += num(s.platformFeeBdt); b.processing += num(s.processingFeeBdt); b.net += netv; b.count++;
  }
  return {
    autoEnabled: pref?.autoEnabled ?? true,
    minPayoutBdt: settings.minPayoutBdt,
    nextPayoutAt: next.scheduledFor.toISOString(),
    nextPayoutPeriod: next.periodKey,
    payableBdt: round2(payable),
    thisMonthBdt: round2(thisMonth),
    pendingBdt: round2(num(pending._sum.providerNetBdt)),
    heldBdt: round2(held),
    hasApprovedAccount: accounts > 0,
    nextBreakdown: { grossBdt: round2(b.gross), platformFeeBdt: round2(b.platform), processingFeeBdt: round2(b.processing), netBdt: round2(b.net), serviceCount: b.count },
    history: history.map((p) => ({
      id: p.id, periodKey: p.batch.periodKey, amountBdt: num(p.amountBdt), status: p.status, method: p.account?.method ?? p.method, last4: p.account?.last4 ?? null,
      reference: p.reference, paidAt: p.paidAt?.toISOString() ?? null, scheduledFor: p.batch.scheduledFor.toISOString(), failureReason: p.failureReason,
    })),
  };
}

export async function setAutoPayout(userId: string, autoEnabled: boolean): Promise<boolean> {
  await getPrisma().partnerPayoutPref.upsert({ where: { userId }, update: { autoEnabled }, create: { userId, autoEnabled } });
  return autoEnabled;
}
