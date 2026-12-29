/**
 * The monthly run: bills for AI technicians, warnings before a deadline, and one notice when a profile leaves the
 * lists. A bill is unique per technician and month and every notice has its own key, so the run can repeat safely.
 */
import { Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { getAiFeeSettings } from '../partner-auth/partner-fee-settings.service.js';
import type { AiFeeSettings } from '../partner-auth/partner-fee-policy.js';

import { notifyPartner } from './partner-package.notify.js';
import { newInvoiceNo, recheckOpenPayments } from './partner-package.payments.js';
import { deleteOldTraffic } from './partner-traffic.service.js';
import {
  billableMonths,
  billDueAt,
  billOverdue,
  DAY_MS,
  dateKeyStart,
  dhakaDateKey,
  monthRange,
  technicianBill,
  type PartnerPackageSettings,
  type TechnicianBill,
} from './partner-package.rules.js';
import { getPackageSettings } from './partner-package.settings.js';

export type BillableTechnician = { id: string; userId: string; joinedAt: Date; isDoctor: boolean };

const dayLabel = (at: Date) => dhakaDateKey(at).split('-').reverse().join('/');
const taka = (value: Prisma.Decimal | number) => Number(value).toLocaleString('bn-BD');

/** What one technician owes for a period. Also used by the app to show the running month. */
export async function technicianBillFor(tech: BillableTechnician, period: { start: Date; end: Date }, fees: AiFeeSettings): Promise<TechnicianBill> {
  const prisma = getPrisma();
  const [sub, services, billed] = await Promise.all([
    prisma.partnerSubscription.findUnique({ where: { kind_providerId: { kind: 'AI_TECHNICIAN', providerId: tech.id } } }),
    prisma.aiServiceRequest.findMany({
      where: {
        technicianProfileId: tech.id,
        status: 'COMPLETED',
        aiServiceRecord: { is: { serviceDate: { gte: period.start, lt: period.end } } },
      },
      select: { finalFee: true },
    }),
    prisma.billingRecord.count({ where: { aiTechnicianId: tech.id, status: { not: 'VOIDED' }, issuedAt: { gte: period.start, lt: period.end } } }),
  ]);
  return technicianBill({
    fees,
    isDoctor: tech.isDoctor,
    joinedAt: tech.joinedAt,
    freeUntil: sub?.freeUntil ?? null,
    customFeeBdt: sub?.customFeeBdt == null ? null : Number(sub.customFeeBdt),
    period,
    servicePrices: services.map((s) => Number(s.finalFee ?? 0)),
    waiverCount: Math.max(services.length, billed),
  });
}

export async function createTechnicianBills(settings: PartnerPackageSettings, now = new Date()): Promise<number> {
  const months = billableMonths(settings.technicianBillingFrom, now);
  if (!months.length) return 0;
  const prisma = getPrisma();
  const fees = await getAiFeeSettings();
  const technicians = await prisma.aiTechnicianProfile.findMany({
    where: { providerStatus: 'ACTIVE' },
    select: { id: true, userId: true, verifiedAt: true, createdAt: true, user: { select: { doctorProfile: { select: { id: true } } } } },
  });
  let created = 0;
  for (const month of months) {
    const period = monthRange(month);
    const done = new Set(
      (await prisma.partnerInvoice.findMany({ where: { type: 'MONTHLY', kind: 'AI_TECHNICIAN', periodKey: month }, select: { providerId: true } }))
        .map((i) => i.providerId),
    );
    for (const t of technicians) {
      const joinedAt = t.verifiedAt ?? t.createdAt;
      if (done.has(t.id) || joinedAt >= period.end) continue;
      const bill = await technicianBillFor({ id: t.id, userId: t.userId, joinedAt, isDoctor: t.user.doctorProfile !== null }, period, fees);
      try {
        const invoice = await prisma.partnerInvoice.create({
          data: {
            invoiceNo: newInvoiceNo(now),
            type: 'MONTHLY',
            status: bill.totalBdt > 0 ? 'DUE' : 'WAIVED',
            kind: 'AI_TECHNICIAN',
            providerId: t.id,
            userId: t.userId,
            periodKey: month,
            periodStart: period.start,
            periodEnd: period.end,
            amountBdt: bill.totalBdt,
            breakdownJson: bill,
            dueAt: bill.totalBdt > 0 ? billDueAt(month, settings.technicianDueDay, settings.warnDays, now) : null,
          },
        });
        created += 1;
        if (invoice.dueAt) {
          await notifyPartner({
            userId: t.userId,
            key: `bill:${invoice.id}`,
            title: 'মাসিক বিল তৈরি হয়েছে',
            body: `এ বিলে ${taka(invoice.amountBdt)} টাকা। ${dayLabel(new Date(invoice.dueAt.getTime() - 1))} তারিখের মধ্যে পরিশোধ করুন।`,
          });
        }
      } catch (error) {
        // Another process made the same bill first.
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      }
    }
  }
  return created;
}

async function warnTechnicians(settings: PartnerPackageSettings, now: Date): Promise<void> {
  const prisma = getPrisma();
  const bills = await prisma.partnerInvoice.findMany({
    where: { type: 'MONTHLY', status: { in: ['DUE', 'SUBMITTED'] }, dueAt: { lte: new Date(now.getTime() + settings.warnDays * DAY_MS) } },
  });
  const free = new Set(
    (await prisma.partnerSubscription.findMany({ where: { kind: 'AI_TECHNICIAN', freeUntil: { gt: now } }, select: { providerId: true } }))
      .map((s) => s.providerId),
  );
  for (const bill of bills) {
    if (free.has(bill.providerId)) continue;
    if (billOverdue(bill, now)) {
      await notifyPartner({ userId: bill.userId, key: `overdue:${bill.id}`, title: 'তালিকায় আপনার প্রোফাইল দেখাচ্ছে না',
        body: `${taka(bill.amountBdt)} টাকার মাসিক বিল বাকি আছে। পরিশোধ করলে প্রোফাইল আবার দেখাবে।` });
    } else if (bill.status === 'DUE' && bill.dueAt && bill.dueAt > now) {
      await notifyPartner({ userId: bill.userId, key: `due-soon:${bill.id}`, title: 'মাসিক বিলের শেষ তারিখ কাছে',
        body: `${dayLabel(new Date(bill.dueAt.getTime() - 1))} তারিখের মধ্যে ${taka(bill.amountBdt)} টাকা দিন। না দিলে প্রোফাইল তালিকায় দেখাবে না।` });
    }
  }
}

async function warnDoctors(settings: PartnerPackageSettings, now: Date): Promise<void> {
  if (!settings.doctorRequiredFrom) return;
  const ruleStart = dateKeyStart(settings.doctorRequiredFrom);
  const warnMs = settings.warnDays * DAY_MS;
  if (ruleStart.getTime() - warnMs > now.getTime()) return;
  const prisma = getPrisma();
  const [doctors, subs] = await Promise.all([
    prisma.doctorProfile.findMany({ where: { providerStatus: 'ACTIVE' }, select: { id: true, userId: true } }),
    prisma.partnerSubscription.findMany({ where: { kind: 'DOCTOR' } }),
  ]);
  const byDoctor = new Map(subs.map((s) => [s.providerId, s]));
  for (const doctor of doctors) {
    const sub = byDoctor.get(doctor.id);
    const paidEnd = sub?.visibleUntil ? sub.visibleUntil.getTime() + settings.doctorGraceDays * DAY_MS : 0;
    // The last moment this doctor is listed: paid or free time, but never before the rule itself starts.
    const listedUntil = Math.max(paidEnd, sub?.freeUntil?.getTime() ?? 0, ruleStart.getTime());
    const key = dhakaDateKey(new Date(listedUntil));
    if (listedUntil <= now.getTime()) {
      await notifyPartner({ userId: doctor.userId, key: `hidden:${doctor.id}:${key}`, title: 'তালিকায় আপনার প্রোফাইল দেখাচ্ছে না',
        body: 'আপনার মাসিক প্যাকেজ চালু নেই। প্যাকেজ নিলে প্রোফাইল আবার দেখাবে।' });
    } else if (listedUntil - warnMs <= now.getTime()) {
      await notifyPartner({ userId: doctor.userId, key: `ending:${doctor.id}:${key}`, title: 'প্যাকেজ নিন',
        body: `${dayLabel(new Date(listedUntil - 1))} তারিখের পর তালিকায় থাকতে মাসিক প্যাকেজ লাগবে।` });
    }
  }
}

/** A failing step is reported and does not stop the others. */
export async function runPackageSweep(now = new Date()): Promise<void> {
  const settings = await getPackageSettings();
  const steps: Array<[string, () => Promise<unknown>]> = [
    ['payments', () => recheckOpenPayments(now)],
    ['bills', () => createTechnicianBills(settings, now)],
    ['technicians', () => (settings.technicianBillingFrom ? warnTechnicians(settings, now) : Promise.resolve())],
    ['doctors', () => warnDoctors(settings, now)],
    ['old traffic', () => deleteOldTraffic(now)],
  ];
  for (const [name, run] of steps) await run().catch((error: unknown) => console.error(`[partner-packages] ${name} step failed`, error));
}

let timer: NodeJS.Timeout | null = null;

export function startPartnerPackageSweeper(intervalMs = 15 * 60_000, onError: (error: unknown) => void = console.error): void {
  if (timer) return;
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runPackageSweep()
      .catch(onError)
      .finally(() => {
        running = false;
      });
  };
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
}
