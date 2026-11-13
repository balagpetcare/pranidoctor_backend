import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { providersOfUser } from './provider.service.js';
import { fail, ok, type FlowResult } from './result.js';

export type VoucherView = {
  paymentId: string;
  serviceRequestId: string;
  serviceTitle: string | null;
  paidAt: string | null;
  settledAt: string | null;
  status: string;
  /** What the customer paid online. */
  amountBdt: number;
  /** Fee rows are shown separately and come out of the provider's share. */
  processingPct: number;
  processingFeeBdt: number;
  platformPct: number;
  platformFeeBdt: number;
  providerNetBdt: number;
};

const n = (d: Prisma.Decimal): number => Number(d.toString());

function mineWhere(refs: { kind: string; providerId: string }[]): Prisma.ServiceRequestWhereInput {
  return { OR: refs.map((r) => (r.kind === 'DOCTOR' ? { assignedDoctorId: r.providerId } : { assignedTechnicianId: r.providerId })) };
}

type Row = Prisma.ServicePaymentGetPayload<{ include: { serviceRequest: { select: { offeringTitle: true } } } }>;
const toVoucher = (p: Row): VoucherView => ({
  paymentId: p.id, serviceRequestId: p.serviceRequestId, serviceTitle: p.serviceRequest.offeringTitle,
  paidAt: p.capturedAt?.toISOString() ?? null, settledAt: p.settledAt?.toISOString() ?? null, status: p.status,
  amountBdt: n(p.amountBdt), processingPct: n(p.processingPct), processingFeeBdt: n(p.processingFeeBdt),
  platformPct: n(p.platformPct), platformFeeBdt: n(p.platformFeeBdt), providerNetBdt: n(p.providerNetBdt),
});

/** Online-paid earnings (cash services are settled through the monthly package, not here). */
export async function onlineEarnings(userId: string) {
  const refs = (await providersOfUser(userId)).filter((r) => r.kind !== 'HEALTH_WORKER');
  if (refs.length === 0) return { settled: { grossBdt: 0, feesBdt: 0, netBdt: 0 }, heldBdt: 0, recent: [] as VoucherView[] };
  const prisma = getPrisma();
  const where = { serviceRequest: mineWhere(refs) };
  const [settled, held, recent] = await Promise.all([
    prisma.servicePayment.aggregate({ where: { ...where, status: 'SETTLED' }, _sum: { amountBdt: true, providerNetBdt: true } }),
    prisma.servicePayment.aggregate({ where: { ...where, status: 'CAPTURED' }, _sum: { providerNetBdt: true } }),
    prisma.servicePayment.findMany({
      where: { ...where, status: { in: ['SETTLED', 'CAPTURED'] } }, orderBy: { capturedAt: 'desc' }, take: 30,
      include: { serviceRequest: { select: { offeringTitle: true } } },
    }),
  ]);
  const gross = Number(settled._sum.amountBdt ?? 0);
  const net = Number(settled._sum.providerNetBdt ?? 0);
  return {
    settled: { grossBdt: gross, feesBdt: Math.round((gross - net) * 100) / 100, netBdt: net },
    /** Captured but not yet released (waiting for OTP / admin). */
    heldBdt: Number(held._sum.providerNetBdt ?? 0),
    recent: recent.map(toVoucher),
  };
}

export async function voucherForRequest(userId: string, requestId: string): Promise<FlowResult<{ vouchers: VoucherView[] }>> {
  const refs = (await providersOfUser(userId)).filter((r) => r.kind !== 'HEALTH_WORKER');
  if (refs.length === 0) return fail(404, 'NOT_FOUND', 'অনুরোধ পাওয়া যায়নি।');
  const rows = await getPrisma().servicePayment.findMany({
    where: { serviceRequestId: requestId, serviceRequest: mineWhere(refs), status: { in: ['SETTLED', 'CAPTURED', 'REFUNDED'] } },
    include: { serviceRequest: { select: { offeringTitle: true } } }, orderBy: { createdAt: 'asc' },
  });
  if (rows.length === 0) return fail(404, 'NOT_FOUND', 'এই অনুরোধে অনলাইন পেমেন্ট নেই।');
  return ok({ vouchers: rows.map(toVoucher) });
}
