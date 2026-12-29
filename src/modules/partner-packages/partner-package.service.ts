/** What the partner app shows about packages, bills and payment. */
import type { PartnerInvoice, PartnerPackage } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { getAiFeeSettings } from '../partner-auth/partner-fee-settings.service.js';

import { technicianBillFor } from './partner-package.billing.js';
import { fail, packageGateway, type PackageResult } from './partner-package.payments.js';
import {
  billOverdue,
  DAY_MS,
  dhakaMonthKey,
  doctorState,
  monthRange,
  technicianState,
  type PartnerPackageSettings,
} from './partner-package.rules.js';
import { getPackageSettings } from './partner-package.settings.js';

export function packageView(p: PartnerPackage) {
  return {
    code: p.code,
    nameBn: p.nameBn,
    nameEn: p.nameEn,
    descriptionBn: p.descriptionBn,
    descriptionEn: p.descriptionEn,
    priceBdt: Number(p.priceBdt),
    durationMonths: p.durationMonths,
    contactsMin: p.contactsMin,
    contactsMax: p.contactsMax,
    maxDistricts: p.maxDistricts,
  };
}

export function invoiceView(i: PartnerInvoice & { package?: { nameBn: string; nameEn: string } | null }, now: Date) {
  return {
    id: i.id,
    invoiceNo: i.invoiceNo,
    type: i.type,
    status: i.status,
    kind: i.kind,
    month: i.periodKey,
    packageNameBn: i.package?.nameBn ?? null,
    packageNameEn: i.package?.nameEn ?? null,
    amountBdt: Number(i.amountBdt),
    breakdown: i.breakdownJson,
    dueAt: i.dueAt?.toISOString() ?? null,
    overdue: billOverdue(i, now),
    method: i.method,
    trxRef: i.trxRef,
    submittedAt: i.submittedAt?.toISOString() ?? null,
    paidAt: i.paidAt?.toISOString() ?? null,
    periodStart: i.periodStart?.toISOString() ?? null,
    periodEnd: i.periodEnd?.toISOString() ?? null,
    reviewNote: i.reviewNote,
    createdAt: i.createdAt.toISOString(),
  };
}

function paymentView(settings: PartnerPackageSettings) {
  return { online: settings.onlinePayment && packageGateway() !== null, manualAccounts: settings.manualAccounts };
}

export async function getPartnerPackage(userId: string, now = new Date()): Promise<PackageResult<object>> {
  const prisma = getPrisma();
  const [doctor, technician] = await Promise.all([
    prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
    prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true, verifiedAt: true, createdAt: true } }),
  ]);
  const activeDoctor = doctor?.providerStatus === 'ACTIVE' ? doctor : null;
  const activeTechnician = technician?.providerStatus === 'ACTIVE' ? technician : null;
  if (!activeDoctor && !activeTechnician) return fail(409, 'NOT_APPROVED', 'অনুমোদন পাওয়ার পর এই পাতা চালু হবে।');

  const [settings, fees, subs, packages, invoices] = await Promise.all([
    getPackageSettings(),
    getAiFeeSettings(),
    prisma.partnerSubscription.findMany({ where: { userId }, include: { package: true } }),
    prisma.partnerPackage.findMany({ where: { kind: 'DOCTOR', isActive: true }, orderBy: [{ sortOrder: 'asc' }, { priceBdt: 'asc' }] }),
    prisma.partnerInvoice.findMany({
      where: { userId, status: { not: 'CANCELLED' } },
      include: { package: { select: { nameBn: true, nameEn: true } } },
      orderBy: { createdAt: 'desc' },
      take: 24,
    }),
  ]);
  const subOf = (kind: string) => subs.find((s) => s.kind === kind) ?? null;

  const doctorSub = subOf('DOCTOR');
  const doctorView = activeDoctor && {
    state: doctorState(settings, doctorSub, now),
    requiredFrom: settings.doctorRequiredFrom,
    visibleUntil: doctorSub?.visibleUntil?.toISOString() ?? null,
    graceUntil: doctorSub?.visibleUntil ? new Date(doctorSub.visibleUntil.getTime() + settings.doctorGraceDays * DAY_MS).toISOString() : null,
    freeUntil: doctorSub?.freeUntil?.toISOString() ?? null,
    current: doctorSub?.package ? packageView(doctorSub.package) : null,
    customPriceBdt: doctorSub?.customFeeBdt == null ? null : Number(doctorSub.customFeeBdt),
    packages: packages.map(packageView),
  };

  const technicianSub = subOf('AI_TECHNICIAN');
  const technicianView = activeTechnician && {
    state: technicianState(settings, technicianSub, invoices.filter((i) => i.type === 'MONTHLY'), now),
    billingFrom: settings.technicianBillingFrom,
    dueDay: settings.technicianDueDay,
    freeUntil: technicianSub?.freeUntil?.toISOString() ?? null,
    monthlyFeeBdt: technicianSub?.customFeeBdt == null ? fees.monthlyFeeBdt : Number(technicianSub.customFeeBdt),
    perServiceFeeBdt: fees.perServiceFeeBdt,
    perServiceFeePercent: fees.perServiceFeePercent,
    waiverTarget: fees.monthlyFeeWaiverServices,
    thisMonth: await technicianBillFor(
      { id: activeTechnician.id, userId, joinedAt: activeTechnician.verifiedAt ?? activeTechnician.createdAt, isDoctor: doctor !== null },
      monthRange(dhakaMonthKey(now)),
      fees,
    ),
  };

  return {
    ok: true,
    data: { doctor: doctorView, technician: technicianView, payment: paymentView(settings), invoices: invoices.map((i) => invoiceView(i, now)) },
  };
}

/** Districts a doctor may cover: the package limit while a package is valid, otherwise the general limit. */
export async function doctorDistrictLimit(doctorId: string, general: number, now = new Date()): Promise<number> {
  const settings = await getPackageSettings();
  if (!settings.doctorRequiredFrom) return general;
  const sub = await getPrisma().partnerSubscription.findUnique({
    where: { kind_providerId: { kind: 'DOCTOR', providerId: doctorId } },
    include: { package: { select: { maxDistricts: true } } },
  });
  const valid = sub?.visibleUntil != null && sub.visibleUntil > now;
  return valid ? Math.min(general, sub.package?.maxDistricts ?? general) : general;
}
