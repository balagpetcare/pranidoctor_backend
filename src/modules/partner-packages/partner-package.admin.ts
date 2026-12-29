/** Admin side: packages, members, invoices. Every change is written to the audit log in the same transaction. */
import { Prisma, type PartnerInvoice } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { fail, notifyPaid, settleInvoice, type PackageResult } from './partner-package.payments.js';
import { notifyPartner } from './partner-package.notify.js';
import {
  cleanTrxRef,
  DAY_MS,
  dateKeyStart,
  doctorState,
  technicianState,
  type PackageKind,
} from './partner-package.rules.js';
import { auditPackageChange, getPackageSettings, type AdminActor } from './partner-package.settings.js';
import { invoiceView } from './partner-package.service.js';
import { doctorsWithoutPackage } from './partner-package.visibility.js';

const PAGE_SIZE = 20;
type Page = { page: number; q?: string | undefined };

export async function adminOverview() {
  const prisma = getPrisma();
  const settings = await getPackageSettings();
  const [packages, submitted, due, duplicates, activeDoctors, activeTechnicians, withoutPackage, paid] = await Promise.all([
    prisma.partnerPackage.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    prisma.partnerInvoice.count({ where: { status: 'SUBMITTED' } }),
    prisma.partnerInvoice.count({ where: { status: 'DUE', type: 'MONTHLY' } }),
    prisma.partnerInvoicePayment.count({ where: { status: 'DUPLICATE' } }),
    prisma.doctorProfile.count({ where: { providerStatus: 'ACTIVE' } }),
    prisma.aiTechnicianProfile.count({ where: { providerStatus: 'ACTIVE' } }),
    doctorsWithoutPackage(settings),
    prisma.partnerInvoice.aggregate({ where: { status: 'PAID', paidAt: { gte: new Date(Date.now() - 30 * DAY_MS) } }, _sum: { amountBdt: true } }),
  ]);
  return {
    settings,
    packages: packages.map((p) => ({ ...p, priceBdt: Number(p.priceBdt) })),
    counts: { submitted, due, duplicates, activeDoctors, activeTechnicians, doctorsWithoutPackage: withoutPackage, paidLast30DaysBdt: Number(paid._sum.amountBdt ?? 0) },
  };
}

export type PackageInput = {
  nameBn: string;
  nameEn: string;
  descriptionBn: string | null;
  descriptionEn: string | null;
  priceBdt: number;
  durationMonths: number;
  contactsMin: number | null;
  contactsMax: number | null;
  maxDistricts: number | null;
  isActive: boolean;
  sortOrder: number;
};

export async function savePackage(id: string | null, input: PackageInput, actor: AdminActor): Promise<PackageResult<{ id: string }>> {
  return getPrisma().$transaction(async (tx) => {
    const before = id ? await tx.partnerPackage.findUnique({ where: { id } }) : null;
    if (id && !before) return fail(404, 'PACKAGE_NOT_FOUND', 'প্যাকেজটি পাওয়া যায়নি।');
    const saved = id
      ? await tx.partnerPackage.update({ where: { id }, data: input })
      : await tx.partnerPackage.create({ data: { ...input, kind: 'DOCTOR', code: `DOCTOR_${Date.now().toString(36).toUpperCase()}` } });
    await auditPackageChange(tx, actor, id ? 'PARTNER_PACKAGE_UPDATED' : 'PARTNER_PACKAGE_CREATED', { type: 'partner_package', id: saved.id }, before, saved);
    return { ok: true, data: { id: saved.id } };
  });
}

export async function listMembers(kind: PackageKind, { page, q }: Page, now = new Date()) {
  const prisma = getPrisma();
  const settings = await getPackageSettings();
  const contains = q ? { contains: q, mode: 'insensitive' as const } : null;
  const where = {
    providerStatus: 'ACTIVE' as const,
    ...(contains ? { OR: [{ displayName: contains }, { user: { is: { phone: contains } } }, { user: { is: { email: contains } } }] } : {}),
  };
  const args = {
    where,
    select: { id: true, displayName: true, user: { select: { phone: true, email: true } } },
    orderBy: [{ displayName: 'asc' as const }, { id: 'asc' as const }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  };
  const [rows, total] =
    kind === 'DOCTOR'
      ? await Promise.all([prisma.doctorProfile.findMany(args), prisma.doctorProfile.count({ where })])
      : await Promise.all([prisma.aiTechnicianProfile.findMany(args), prisma.aiTechnicianProfile.count({ where })]);
  const ids = rows.map((r) => r.id);
  const [subs, bills] = await Promise.all([
    prisma.partnerSubscription.findMany({ where: { kind, providerId: { in: ids } }, include: { package: { select: { nameBn: true, nameEn: true } } } }),
    prisma.partnerInvoice.findMany({ where: { kind, providerId: { in: ids }, type: 'MONTHLY', status: { in: ['DUE', 'SUBMITTED'] } } }),
  ]);
  return {
    page,
    pageSize: PAGE_SIZE,
    total,
    items: rows.map((r) => {
      const sub = subs.find((s) => s.providerId === r.id) ?? null;
      const open = bills.filter((b) => b.providerId === r.id);
      return {
        id: r.id,
        name: r.displayName,
        phone: r.user.phone,
        email: r.user.email,
        state: kind === 'DOCTOR' ? doctorState(settings, sub, now) : technicianState(settings, sub, open, now),
        packageNameBn: sub?.package?.nameBn ?? null,
        packageNameEn: sub?.package?.nameEn ?? null,
        visibleUntil: sub?.visibleUntil?.toISOString() ?? null,
        freeUntil: sub?.freeUntil?.toISOString() ?? null,
        customFeeBdt: sub?.customFeeBdt == null ? null : Number(sub.customFeeBdt),
        adminNote: sub?.adminNote ?? null,
        openBillsBdt: open.reduce((sum, b) => sum + Number(b.amountBdt), 0),
      };
    }),
  };
}

export type MemberChange = { extendDays: number; freeUntil: string | null; customFeeBdt: number | null; adminNote: string | null };

export async function updateMember(kind: PackageKind, providerId: string, change: MemberChange, actor: AdminActor, now = new Date()): Promise<PackageResult<{ id: string }>> {
  if (kind === 'AI_TECHNICIAN' && change.extendDays > 0) return fail(422, 'NOT_FOR_TECHNICIAN', 'টেকনিশিয়ানের জন্য ফ্রি সময় দিন।');
  if (kind === 'DOCTOR' && change.customFeeBdt === 0) return fail(422, 'USE_FREE_TIME', 'বিনামূল্যে দিতে চাইলে ফ্রি সময় দিন।');
  return getPrisma().$transaction(async (tx) => {
    const args = { where: { id: providerId }, select: { userId: true } };
    const profile = kind === 'DOCTOR' ? await tx.doctorProfile.findUnique(args) : await tx.aiTechnicianProfile.findUnique(args);
    if (!profile) return fail(404, 'PROVIDER_NOT_FOUND', 'সেবাদাতা পাওয়া যায়নি।');
    const key = { kind, providerId };
    await tx.partnerSubscription.upsert({ where: { kind_providerId: key }, create: { ...key, userId: profile.userId }, update: {} });
    await tx.$queryRaw`SELECT id FROM "PartnerSubscription" WHERE kind = ${kind}::"ProviderKind" AND "providerId" = ${providerId} FOR UPDATE`;
    const before = await tx.partnerSubscription.findUniqueOrThrow({ where: { kind_providerId: key } });
    const from = before.visibleUntil && before.visibleUntil > now ? before.visibleUntil : now;
    const after = await tx.partnerSubscription.update({
      where: { id: before.id },
      data: {
        ...(change.extendDays > 0 ? { visibleUntil: new Date(from.getTime() + change.extendDays * DAY_MS) } : {}),
        // The chosen date is included.
        freeUntil: change.freeUntil ? new Date(dateKeyStart(change.freeUntil).getTime() + DAY_MS) : null,
        customFeeBdt: change.customFeeBdt,
        adminNote: change.adminNote,
      },
    });
    await auditPackageChange(tx, actor, 'PARTNER_MEMBER_UPDATED', { type: 'partner_subscription', id: before.id }, before, after);
    return { ok: true, data: { id: after.id } };
  });
}

export async function listInvoices({ page, q, status, kind }: Page & { status?: string | undefined; kind?: PackageKind | undefined }, now = new Date()) {
  const prisma = getPrisma();
  const contains = q ? { contains: q, mode: 'insensitive' as const } : null;
  const users = contains
    ? await prisma.user.findMany({
        where: {
          OR: [
            { phone: contains },
            { email: contains },
            { doctorProfile: { is: { displayName: contains } } },
            { aiTechnicianProfile: { is: { displayName: contains } } },
          ],
        },
        select: { id: true },
        take: 200,
      })
    : [];
  const where: Prisma.PartnerInvoiceWhereInput = {
    ...(kind ? { kind } : {}),
    ...(status === 'DUPLICATE'
      ? { payments: { some: { status: 'DUPLICATE' } } }
      : status
        ? { status: status as PartnerInvoice['status'] }
        : { status: { not: 'CANCELLED' } }),
    ...(contains ? { OR: [{ invoiceNo: contains }, { trxRef: contains }, { userId: { in: users.map((u) => u.id) } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.partnerInvoice.findMany({
      where,
      include: { package: { select: { nameBn: true, nameEn: true } }, payments: { where: { status: 'DUPLICATE' }, select: { id: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.partnerInvoice.count({ where }),
  ]);
  const people = await prisma.user.findMany({
    where: { id: { in: rows.map((r) => r.userId) } },
    select: { id: true, phone: true, doctorProfile: { select: { displayName: true } }, aiTechnicianProfile: { select: { displayName: true } } },
  });
  const byId = new Map(people.map((p) => [p.id, p]));
  return {
    page,
    pageSize: PAGE_SIZE,
    total,
    items: rows.map((r) => {
      const person = byId.get(r.userId);
      return {
        ...invoiceView(r, now),
        payerNumber: r.payerNumber,
        partnerName: person?.doctorProfile?.displayName ?? person?.aiTechnicianProfile?.displayName ?? null,
        partnerPhone: person?.phone ?? null,
        duplicatePayments: r.payments.length,
      };
    }),
  };
}

export type InvoiceDecision =
  | { action: 'APPROVE' | 'REJECT' | 'WAIVE'; note: string | null }
  | { action: 'RECORD'; method: string; trxRef: string | null; note: string | null };

export async function decideInvoice(id: string, decision: InvoiceDecision, actor: AdminActor, now = new Date()): Promise<PackageResult<{ status: string }>> {
  const conflict = () => fail(409, 'INVOICE_CHANGED', 'বিলটির অবস্থা বদলে গেছে। আবার লোড করুন।');
  let result: PackageResult<{ invoice: PartnerInvoice }>;
  try {
    result = await getPrisma().$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PartnerInvoice" WHERE id = ${id} FOR UPDATE`;
      const before = await tx.partnerInvoice.findUnique({ where: { id } });
      if (!before) return fail(404, 'INVOICE_NOT_FOUND', 'বিলটি পাওয়া যায়নি।');
      const reviewed = { reviewedById: actor.id, reviewNote: decision.note };
      let invoice: PartnerInvoice | null;
      if (decision.action === 'APPROVE') {
        if (before.status !== 'SUBMITTED') return conflict();
        invoice = await settleInvoice(tx, id, { method: before.method ?? 'CASH', ...reviewed }, now);
      } else if (decision.action === 'RECORD') {
        if (before.status !== 'DUE' && before.status !== 'SUBMITTED') return conflict();
        const trxRef = decision.trxRef ? cleanTrxRef(decision.trxRef) : null;
        if (decision.trxRef && !trxRef) return fail(422, 'INVALID_TRX', 'ট্রানজেকশন নম্বরটি ঠিক নয়।');
        invoice = await settleInvoice(tx, id, { method: decision.method, trxRef, ...reviewed }, now);
      } else if (decision.action === 'REJECT') {
        if (before.status !== 'SUBMITTED') return conflict();
        if (!decision.note) return fail(422, 'NOTE_REQUIRED', 'কারণ লিখুন।');
        // The reference is freed, so a mistyped number can be sent again. The audit row keeps the old one.
        invoice = await tx.partnerInvoice.update({ where: { id }, data: { status: 'DUE', trxRef: null, submittedAt: null, ...reviewed } });
      } else {
        if (before.type !== 'MONTHLY' || before.status !== 'DUE') return conflict();
        invoice = await tx.partnerInvoice.update({ where: { id }, data: { status: 'WAIVED', ...reviewed } });
      }
      if (!invoice) return conflict();
      await auditPackageChange(tx, actor, `PARTNER_INVOICE_${decision.action}`, { type: 'partner_invoice', id }, before, invoice);
      return { ok: true, data: { invoice } };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return fail(409, 'TRX_USED', 'এই ট্রানজেকশন নম্বরটি আগে ব্যবহার করা হয়েছে।');
    }
    throw error;
  }
  if (!result.ok) return result;
  const { invoice } = result.data;
  if (invoice.status === 'PAID') await notifyPaid(invoice);
  if (decision.action === 'REJECT') {
    await notifyPartner({
      userId: invoice.userId,
      key: `rejected:${invoice.id}:${now.getTime()}`,
      title: 'পেমেন্ট মেলেনি',
      body: `কারণ: ${decision.note}। ঠিক তথ্য দিয়ে আবার পাঠান।`,
    });
  }
  return { ok: true, data: { status: invoice.status } };
}

