import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import { revealNumber } from './account.service.js';
import { decidePayout, isPayable, monthStart, nextPayoutPeriod, payoutInstant, payoutReference, periodKeyOf, MONTH_KEY } from './payout.rules.js';
import { audit, dec, num, round2, toCsv, type Actor } from './payout.shared.js';
import { getSettings } from './settings.service.js';

import type { PartnerPayoutAccount } from '../../generated/prisma/index.js';

export type DraftSummary = { batchId: string; periodKey: string; scheduledFor: string; readyCount: number; totalBdt: number; heldCount: number; noAccountCount: number };

const chunk = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/**
 * Builds (or rebuilds) the draft for one month. Money already in a payout is never taken again,
 * and a draft can be rebuilt as often as needed until it is approved.
 */
export async function buildDraft(opts: { actor: Actor | null; now?: Date; periodKey?: string }): Promise<FlowResult<DraftSummary>> {
  const prisma = getPrisma();
  const now = opts.now ?? new Date();
  const settings = await getSettings();
  if (settings.emergencyStop) return fail(423, 'STOPPED', 'জরুরি বন্ধ চালু আছে, ব্যাচ বানানো যাবে না।');
  if (opts.periodKey && !MONTH_KEY.test(opts.periodKey)) return fail(422, 'VALIDATION_ERROR', 'মাসের নাম সঠিক নয়।');

  const holidays = new Set(settings.holidays);
  const target = opts.periodKey
    ? { periodKey: opts.periodKey, scheduledFor: payoutInstant(opts.periodKey, settings.hourOfDay, holidays) }
    : nextPayoutPeriod(now, settings.hourOfDay, holidays);

  const existing = await prisma.payoutBatch.findUnique({ where: { periodKey: target.periodKey } });
  if (existing && existing.status !== 'DRAFT') return fail(409, 'BATCH_LOCKED', 'এই মাসের ব্যাচ আগেই অনুমোদিত হয়েছে।');

  const cutoff = monthStart(periodKeyOf(target.scheduledFor));
  const candidates = await prisma.servicePayment.findMany({
    where: { status: 'SETTLED', settledAt: { lt: cutoff } },
    select: { id: true, amountBdt: true, providerNetBdt: true, settledAt: true, serviceRequestId: true, serviceRequest: { select: { assignedDoctorId: true, assignedTechnicianId: true } } },
  });

  // Payments already inside another payout (not this draft, which is being rebuilt).
  const taken = new Set<string>();
  for (const ids of chunk(candidates.map((c) => c.id), 5000)) {
    const rows = await prisma.partnerPayoutItem.findMany({
      where: { servicePaymentId: { in: ids }, ...(existing ? { payout: { batchId: { not: existing.id } } } : {}) },
      select: { servicePaymentId: true },
    });
    rows.forEach((r) => taken.add(r.servicePaymentId));
  }

  const requestIds = [...new Set(candidates.map((c) => c.serviceRequestId))];
  const disputedRequests = new Set<string>();
  for (const ids of chunk(requestIds, 5000)) {
    const rows = await prisma.serviceDispute.findMany({ where: { serviceRequestId: { in: ids }, status: 'OPEN' }, select: { serviceRequestId: true } });
    rows.forEach((r) => disputedRequests.add(r.serviceRequestId));
  }
  const holds = await prisma.payoutHold.findMany({ where: { releasedAt: null }, select: { userId: true, servicePaymentId: true } });
  const heldPayments = new Set(holds.flatMap((h) => (h.servicePaymentId ? [h.servicePaymentId] : [])));
  const heldUsers = new Set(holds.flatMap((h) => (h.userId ? [h.userId] : [])));

  const doctorIds = [...new Set(candidates.flatMap((c) => (c.serviceRequest.assignedDoctorId ? [c.serviceRequest.assignedDoctorId] : [])))];
  const techIds = [...new Set(candidates.flatMap((c) => (c.serviceRequest.assignedTechnicianId ? [c.serviceRequest.assignedTechnicianId] : [])))];
  const [doctors, techs] = await Promise.all([
    prisma.doctorProfile.findMany({ where: { id: { in: doctorIds } }, select: { id: true, userId: true, providerStatus: true } }),
    prisma.aiTechnicianProfile.findMany({ where: { id: { in: techIds } }, select: { id: true, userId: true, providerStatus: true } }),
  ]);
  const doctorUser = new Map(doctors.map((d) => [d.id, d]));
  const techUser = new Map(techs.map((t) => [t.id, t]));

  type Group = { gross: number; net: number; ids: string[]; amounts: number[]; suspended: boolean };
  const groups = new Map<string, Group>();
  const payOpts = { scheduledFor: target.scheduledFor, waitHours: settings.waitHours, held: heldPayments, disputed: new Set<string>() };
  for (const c of candidates) {
    if (taken.has(c.id)) continue;
    const owner = (c.serviceRequest.assignedDoctorId ? doctorUser.get(c.serviceRequest.assignedDoctorId) : null) ?? (c.serviceRequest.assignedTechnicianId ? techUser.get(c.serviceRequest.assignedTechnicianId) : null);
    if (!owner) continue;
    const payable = isPayable(
      { id: c.id, providerNetBdt: num(c.providerNetBdt), amountBdt: num(c.amountBdt), settledAt: c.settledAt },
      { ...payOpts, disputed: disputedRequests.has(c.serviceRequestId) ? new Set([c.id]) : payOpts.disputed },
    );
    if (!payable) continue;
    const g = groups.get(owner.userId) ?? { gross: 0, net: 0, ids: [], amounts: [], suspended: false };
    g.gross += num(c.amountBdt);
    g.net += num(c.providerNetBdt);
    g.ids.push(c.id);
    g.amounts.push(num(c.providerNetBdt));
    g.suspended = g.suspended || owner.providerStatus === 'SUSPENDED';
    groups.set(owner.userId, g);
  }

  const userIds = [...groups.keys()];
  const [prefs, accounts] = await Promise.all([
    prisma.partnerPayoutPref.findMany({ where: { userId: { in: userIds } } }),
    prisma.partnerPayoutAccount.findMany({ where: { userId: { in: userIds }, status: 'APPROVED', removedAt: null, usableFrom: { lte: target.scheduledFor } }, orderBy: [{ isDefault: 'desc' }, { reviewedAt: 'desc' }] }),
  ]);
  const prefOf = new Map(prefs.map((p) => [p.userId, p.autoEnabled]));
  const accountOf = new Map<string, PartnerPayoutAccount>();
  for (const a of accounts) if (!accountOf.has(a.userId)) accountOf.set(a.userId, a);

  const ordered = userIds.sort();
  const rows = ordered.flatMap((userId, i) => {
    const g = groups.get(userId)!;
    const account = accountOf.get(userId) ?? null;
    const d = decidePayout({
      netBdt: round2(g.net),
      minPayoutBdt: settings.minPayoutBdt,
      autoEnabled: settings.autoEnabled && (prefOf.get(userId) ?? true),
      partnerHeld: heldUsers.has(userId),
      suspended: g.suspended,
      hasUsableAccount: account !== null,
    });
    if (d.status === 'SKIP') return [];
    return [{ userId, g, account, d, reference: payoutReference(target.periodKey, i + 1) }];
  });

  const ready = rows.filter((r) => r.d.status === 'READY');
  const totalBdt = round2(ready.reduce((s, r) => s + r.g.net, 0));

  const batchId = await prisma.$transaction(async (tx) => {
    let id = existing?.id;
    if (id) {
      await tx.partnerPayout.deleteMany({ where: { batchId: id } });
      await tx.payoutBatch.update({ where: { id }, data: { scheduledFor: target.scheduledFor, totalBdt: dec(totalBdt), partnerCount: ready.length, approvedByAdminId: null, approvedAt: null } });
    } else {
      id = (await tx.payoutBatch.create({ data: { periodKey: target.periodKey, scheduledFor: target.scheduledFor, totalBdt: dec(totalBdt), partnerCount: ready.length, createdByAdminId: opts.actor?.id ?? null } })).id;
    }
    for (const r of rows) {
      await tx.partnerPayout.create({
        data: {
          batchId: id,
          userId: r.userId,
          accountId: r.account?.id ?? null,
          method: r.account?.method ?? null,
          amountBdt: dec(round2(r.g.net)),
          grossBdt: dec(round2(r.g.gross)),
          feesBdt: dec(round2(r.g.gross - r.g.net)),
          serviceCount: r.g.ids.length,
          status: r.d.status,
          holdReason: r.d.reason,
          reference: r.reference,
          // Only a payout that will really be paid claims its payments, so held money stays free for next month.
          ...(r.d.status === 'READY' ? { items: { create: r.g.ids.map((pid, k) => ({ servicePaymentId: pid, amountBdt: dec(r.g.amounts[k]!) })) } } : {}),
        },
      });
    }
    await audit(tx, opts.actor, 'payout.batch.draft', { type: 'PayoutBatch', id }, null, { periodKey: target.periodKey, ready: ready.length, totalBdt });
    return id;
  });

  return ok({
    batchId,
    periodKey: target.periodKey,
    scheduledFor: target.scheduledFor.toISOString(),
    readyCount: ready.length,
    totalBdt,
    heldCount: rows.filter((r) => r.d.status === 'HELD').length,
    noAccountCount: rows.filter((r) => r.d.status === 'NO_ACCOUNT').length,
  });
}

/** One person prepares, another approves. A batch the system prepared can be approved by any admin. */
export async function approveBatch(actor: Actor, batchId: string, now: Date = new Date()): Promise<FlowResult<{ id: string; status: string }>> {
  const prisma = getPrisma();
  const settings = await getSettings();
  if (settings.emergencyStop) return fail(423, 'STOPPED', 'জরুরি বন্ধ চালু আছে।');
  const batch = await prisma.payoutBatch.findUnique({ where: { id: batchId } });
  if (!batch) return fail(404, 'NOT_FOUND', 'ব্যাচ পাওয়া যায়নি।');
  if (batch.status !== 'DRAFT') return fail(409, 'NOT_DRAFT', 'ব্যাচটি এখন অনুমোদনের অবস্থায় নেই।');
  if (batch.createdByAdminId === actor.id) return fail(403, 'SAME_PERSON', 'যিনি ব্যাচ বানিয়েছেন তিনি অনুমোদন করতে পারবেন না।');

  const stale = await prisma.partnerPayout.findMany({
    where: { batchId, status: 'READY' },
    select: { id: true, account: { select: { status: true, removedAt: true, usableFrom: true } } },
  });
  const bad = stale.filter((p) => !p.account || p.account.status !== 'APPROVED' || p.account.removedAt || (p.account.usableFrom && p.account.usableFrom.getTime() > batch.scheduledFor.getTime()));
  if (bad.length > 0) return fail(409, 'ACCOUNT_CHANGED', `${bad.length}টি পেআউটের অ্যাকাউন্ট বদলেছে। ব্যাচ আবার বানিয়ে নিন।`);

  await prisma.$transaction(async (tx) => {
    await tx.payoutBatch.update({ where: { id: batchId }, data: { status: 'APPROVED', approvedByAdminId: actor.id, approvedAt: now } });
    await audit(tx, actor, 'payout.batch.approve', { type: 'PayoutBatch', id: batchId }, { status: 'DRAFT' }, { status: 'APPROVED', totalBdt: num(batch.totalBdt), partnerCount: batch.partnerCount });
  });
  return ok({ id: batchId, status: 'APPROVED' });
}

/** Releasing a draft or approved batch frees every payment in it for the next batch. */
export async function cancelBatch(actor: Actor, batchId: string, reason: string): Promise<FlowResult<{ id: string }>> {
  const prisma = getPrisma();
  const batch = await prisma.payoutBatch.findUnique({ where: { id: batchId } });
  if (!batch) return fail(404, 'NOT_FOUND', 'ব্যাচ পাওয়া যায়নি।');
  if (!['DRAFT', 'APPROVED'].includes(batch.status)) return fail(409, 'LOCKED', 'ফাইল নামানোর পর ব্যাচ বাতিল করা যায় না। ফল আপলোড করুন।');
  if (!reason.trim()) return fail(422, 'REASON_REQUIRED', 'বাতিলের কারণ লিখুন।');
  await prisma.$transaction(async (tx) => {
    await tx.partnerPayout.deleteMany({ where: { batchId } });
    await tx.payoutBatch.update({ where: { id: batchId }, data: { status: 'CANCELLED' } });
    await audit(tx, actor, 'payout.batch.cancel', { type: 'PayoutBatch', id: batchId }, { status: batch.status }, { status: 'CANCELLED' }, reason);
  });
  return ok({ id: batchId });
}

export const PAYMENT_FILE_HEADER = ['Reference', 'Method', 'Partner', 'Account name', 'Account number', 'Bank', 'Branch', 'Routing', 'Amount BDT'];

/** The only place a full account number leaves the system. Each download is audited. */
export async function exportBatch(actor: Actor, batchId: string): Promise<FlowResult<{ filename: string; csv: string; rows: number }>> {
  const prisma = getPrisma();
  const settings = await getSettings();
  if (settings.emergencyStop) return fail(423, 'STOPPED', 'জরুরি বন্ধ চালু আছে।');
  const batch = await prisma.payoutBatch.findUnique({ where: { id: batchId } });
  if (!batch) return fail(404, 'NOT_FOUND', 'ব্যাচ পাওয়া যায়নি।');
  if (batch.status !== 'APPROVED' && batch.status !== 'EXPORTED') return fail(409, 'NOT_APPROVED', 'অনুমোদনের পর ফাইল নামানো যাবে।');

  const payouts = await prisma.partnerPayout.findMany({ where: { batchId, status: 'READY' }, include: { account: true }, orderBy: { reference: 'asc' } });
  const userIds = payouts.map((p) => p.userId);
  const [docs, techs] = await Promise.all([
    prisma.doctorProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, displayName: true } }),
    prisma.aiTechnicianProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, displayName: true } }),
  ]);
  const names = new Map<string, string>();
  for (const p of [...techs, ...docs]) if (p.displayName) names.set(p.userId, p.displayName);

  const lines: (string | number)[][] = [PAYMENT_FILE_HEADER];
  for (const p of payouts) {
    if (!p.account) return fail(409, 'ACCOUNT_MISSING', 'একটি পেআউটের অ্যাকাউন্ট নেই, ব্যাচ আবার বানান।');
    lines.push([p.reference, p.account.method, names.get(p.userId) ?? '', p.account.holderName, revealNumber(p.account), p.account.bankName ?? '', p.account.branchName ?? '', p.account.routingNo ?? '', num(p.amountBdt).toFixed(2)]);
  }
  await prisma.$transaction(async (tx) => {
    if (batch.status === 'APPROVED') await tx.payoutBatch.update({ where: { id: batchId }, data: { status: 'EXPORTED', exportedByAdminId: actor.id, exportedAt: new Date() } });
    await audit(tx, actor, 'payout.batch.export', { type: 'PayoutBatch', id: batchId }, null, { rows: payouts.length });
  });
  return ok({ filename: `partner-payout-${batch.periodKey}.csv`, csv: toCsv(lines), rows: payouts.length });
}

export type ResultRow = { reference: string; status: 'PAID' | 'FAILED'; bankRef?: string; reason?: string };

/** Marks what the bank or wallet reported. Running it twice changes nothing the second time. */
export async function importResults(actor: Actor, batchId: string, rows: ResultRow[], now: Date = new Date()): Promise<FlowResult<{ paid: number; failed: number; skipped: number; unknown: string[]; batchDone: boolean }>> {
  const prisma = getPrisma();
  const batch = await prisma.payoutBatch.findUnique({ where: { id: batchId } });
  if (!batch) return fail(404, 'NOT_FOUND', 'ব্যাচ পাওয়া যায়নি।');
  if (batch.status !== 'EXPORTED') return fail(409, 'NOT_EXPORTED', 'পেমেন্ট ফাইল নামানোর পর ফল আপলোড করা যাবে।');

  let paid = 0;
  let failed = 0;
  let skipped = 0;
  const unknown: string[] = [];
  const byRef = new Map((await prisma.partnerPayout.findMany({ where: { batchId } })).map((p) => [p.reference, p]));

  let done = false;
  await prisma.$transaction(async (tx) => {
    for (const r of rows) {
      const p = byRef.get(r.reference);
      if (!p) { unknown.push(r.reference); continue; }
      if (p.status !== 'READY') { skipped++; continue; }
      if (r.status === 'PAID') {
        await tx.partnerPayout.update({ where: { id: p.id }, data: { status: 'PAID', paidAt: now, bankRef: r.bankRef?.slice(0, 64) ?? null } });
        paid++;
      } else {
        // A failed payout gives its payments back, so the next batch picks them up again.
        await tx.partnerPayoutItem.deleteMany({ where: { payoutId: p.id } });
        await tx.partnerPayout.update({ where: { id: p.id }, data: { status: 'FAILED', failureReason: (r.reason ?? 'ব্যাংক বা ওয়ালেট টাকা নেয়নি').slice(0, 200) } });
        failed++;
      }
    }
    const left = await tx.partnerPayout.count({ where: { batchId, status: 'READY' } });
    done = left === 0;
    if (done) await tx.payoutBatch.update({ where: { id: batchId }, data: { status: 'DONE' } });
    await audit(tx, actor, 'payout.batch.results', { type: 'PayoutBatch', id: batchId }, null, { paid, failed, skipped, unknown: unknown.length, done });
  });
  return ok({ paid, failed, skipped, unknown, batchDone: done });
}

// ───────────────────────────── Holds ─────────────────────────────

export async function createHold(actor: Actor, input: { userId?: string; servicePaymentId?: string; reason: string }): Promise<FlowResult<{ id: string }>> {
  if (!input.userId === !input.servicePaymentId) return fail(422, 'VALIDATION_ERROR', 'পার্টনার বা একটি পেমেন্ট, যেকোনো একটি বাছুন।');
  if (input.reason.trim().length < 3) return fail(422, 'REASON_REQUIRED', 'কারণ লিখুন।');
  const prisma = getPrisma();
  const hold = await prisma.$transaction(async (tx) => {
    const h = await tx.payoutHold.create({ data: { userId: input.userId ?? null, servicePaymentId: input.servicePaymentId ?? null, reason: input.reason.trim().slice(0, 200), createdByAdminId: actor.id } });
    await audit(tx, actor, 'payout.hold.create', { type: 'PayoutHold', id: h.id }, null, { userId: input.userId ?? null, servicePaymentId: input.servicePaymentId ?? null }, input.reason);
    return h;
  });
  return ok({ id: hold.id });
}

export async function releaseHold(actor: Actor, id: string): Promise<FlowResult<{ id: string }>> {
  const prisma = getPrisma();
  const hold = await prisma.payoutHold.findUnique({ where: { id } });
  if (!hold) return fail(404, 'NOT_FOUND', 'হোল্ড পাওয়া যায়নি।');
  if (hold.releasedAt) return fail(409, 'ALREADY_RELEASED', 'হোল্ডটি আগেই ছাড়া হয়েছে।');
  await prisma.$transaction(async (tx) => {
    await tx.payoutHold.update({ where: { id }, data: { releasedAt: new Date(), releasedByAdminId: actor.id } });
    await audit(tx, actor, 'payout.hold.release', { type: 'PayoutHold', id }, null, null);
  });
  return ok({ id });
}

export async function listHolds() {
  return getPrisma().payoutHold.findMany({ where: { releasedAt: null }, orderBy: { createdAt: 'desc' }, take: 200 });
}

// ───────────────────────────── Reading ─────────────────────────────

export async function listBatches() {
  const rows = await getPrisma().payoutBatch.findMany({ orderBy: { scheduledFor: 'desc' }, take: 24, include: { payouts: { select: { status: true } } } });
  return rows.map((b) => ({
    id: b.id, periodKey: b.periodKey, scheduledFor: b.scheduledFor.toISOString(), status: b.status, totalBdt: num(b.totalBdt), partnerCount: b.partnerCount,
    failed: b.payouts.filter((p) => p.status === 'FAILED').length, held: b.payouts.filter((p) => p.status === 'HELD').length, noAccount: b.payouts.filter((p) => p.status === 'NO_ACCOUNT').length,
  }));
}

export async function getBatch(id: string) {
  const prisma = getPrisma();
  const b = await prisma.payoutBatch.findUnique({ where: { id }, include: { payouts: { include: { account: { select: { method: true, last4: true, bankName: true } } }, orderBy: { reference: 'asc' } } } });
  if (!b) return null;
  const userIds = b.payouts.map((p) => p.userId);
  const [docs, techs] = await Promise.all([
    prisma.doctorProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, displayName: true } }),
    prisma.aiTechnicianProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, displayName: true } }),
  ]);
  const kind = new Map<string, string>();
  const names = new Map<string, string>();
  for (const p of techs) { kind.set(p.userId, 'AI_TECHNICIAN'); if (p.displayName) names.set(p.userId, p.displayName); }
  for (const p of docs) { kind.set(p.userId, 'DOCTOR'); if (p.displayName) names.set(p.userId, p.displayName); }
  return {
    id: b.id, periodKey: b.periodKey, scheduledFor: b.scheduledFor.toISOString(), status: b.status, totalBdt: num(b.totalBdt), partnerCount: b.partnerCount,
    createdByAdminId: b.createdByAdminId, approvedByAdminId: b.approvedByAdminId,
    payouts: b.payouts.map((p) => ({
      id: p.id, userId: p.userId, partnerName: names.get(p.userId) ?? 'পার্টনার', partnerKind: kind.get(p.userId) ?? 'DOCTOR', reference: p.reference, status: p.status, holdReason: p.holdReason,
      amountBdt: num(p.amountBdt), grossBdt: num(p.grossBdt), feesBdt: num(p.feesBdt), serviceCount: p.serviceCount,
      method: p.method, last4: p.account?.last4 ?? null, failureReason: p.failureReason, bankRef: p.bankRef, paidAt: p.paidAt?.toISOString() ?? null,
    })),
  };
}
