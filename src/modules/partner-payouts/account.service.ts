import { createHmac } from 'node:crypto';

import { getPrisma } from '../../shared/database/prisma.js';
import { providersOfUser } from '../service-flow/provider.service.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { decryptAccountNumber, encryptAccountNumber } from '../telemed/payout-accounts/account-crypto.js';
import { maskAccountNumber, PayoutAccountError, validatePayoutAccount, type PayoutAccountInput } from '../telemed/payout-accounts/payout-account.js';

import { getSettings } from './settings.service.js';
import { audit, type Actor } from './payout.shared.js';

import type { PartnerPayoutAccount } from '../../generated/prisma/index.js';

const MAX_ACCOUNTS = 5;
const key = (): string | undefined => process.env.TELEMED_PAYOUT_ENC_KEY;

/** Same number on two partners gives the same hash, so admin can be warned without decrypting anything. */
export function numberHash(method: string, number: string): string {
  return createHmac('sha256', key() ?? 'unset').update(`${method}:${number}`).digest('hex');
}

export type AccountView = {
  id: string;
  method: string;
  holderName: string;
  masked: string;
  bankName: string | null;
  status: string;
  reviewNote: string | null;
  isDefault: boolean;
  usableFrom: string | null;
  createdAt: string;
};

const view = (a: PartnerPayoutAccount): AccountView => ({
  id: a.id,
  method: a.method,
  holderName: a.holderName,
  masked: maskAccountNumber(a.last4.padStart(8, '*')),
  bankName: a.bankName,
  status: a.status,
  reviewNote: a.reviewNote,
  isDefault: a.isDefault,
  usableFrom: a.usableFrom?.toISOString() ?? null,
  createdAt: a.createdAt.toISOString(),
});

/** Money can go to doctors and AI technicians. Health workers earn nothing through the platform. */
async function payeeCheck(userId: string): Promise<boolean> {
  return (await providersOfUser(userId)).some((r) => r.kind !== 'HEALTH_WORKER');
}

export async function listMyAccounts(userId: string): Promise<AccountView[]> {
  const rows = await getPrisma().partnerPayoutAccount.findMany({ where: { userId, removedAt: null }, orderBy: { createdAt: 'desc' } });
  return rows.map(view);
}

export async function addAccount(userId: string, input: PayoutAccountInput): Promise<FlowResult<AccountView>> {
  if (!(await payeeCheck(userId))) return fail(403, 'NOT_A_PARTNER', 'শুধু ডাক্তার ও এআই টেকনিশিয়ান পেআউট অ্যাকাউন্ট যোগ করতে পারেন।');
  let clean: ReturnType<typeof validatePayoutAccount>;
  try {
    clean = validatePayoutAccount(input);
  } catch (e) {
    if (e instanceof PayoutAccountError) return fail(422, 'VALIDATION_ERROR', e.message);
    throw e;
  }
  if (clean.method === 'BANK' && !/^\d{9}$/.test(clean.routingNumber ?? '')) return fail(422, 'VALIDATION_ERROR', 'রাউটিং নম্বর ৯ সংখ্যার হতে হবে।');
  if (!key()) return fail(503, 'NOT_CONFIGURED', 'পেআউট অ্যাকাউন্ট সংরক্ষণ এখন চালু নেই।');

  const prisma = getPrisma();
  const hash = numberHash(clean.method, clean.accountNumber);
  const mine = await prisma.partnerPayoutAccount.findMany({ where: { userId, removedAt: null }, select: { numberHash: true, status: true } });
  if (mine.some((a) => a.numberHash === hash && a.status !== 'REJECTED')) return fail(409, 'DUPLICATE', 'এই অ্যাকাউন্ট আগেই যোগ করা আছে।');
  if (mine.length >= MAX_ACCOUNTS) return fail(422, 'LIMIT', `সর্বোচ্চ ${MAX_ACCOUNTS}টি অ্যাকাউন্ট রাখা যায়।`);

  const row = await prisma.partnerPayoutAccount.create({
    data: {
      userId,
      method: clean.method,
      holderName: clean.accountName,
      numberEnc: encryptAccountNumber(clean.accountNumber, key()),
      last4: clean.accountNumber.slice(-4),
      numberHash: hash,
      bankName: clean.bankName ?? null,
      branchName: clean.branchName || null,
      routingNo: clean.routingNumber || null,
    },
  });
  return ok(view(row));
}

export async function setDefaultAccount(userId: string, id: string): Promise<FlowResult<{ id: string }>> {
  const prisma = getPrisma();
  const acc = await prisma.partnerPayoutAccount.findFirst({ where: { id, userId, removedAt: null } });
  if (!acc) return fail(404, 'NOT_FOUND', 'অ্যাকাউন্ট পাওয়া যায়নি।');
  if (acc.status !== 'APPROVED') return fail(409, 'NOT_APPROVED', 'যাচাই হওয়ার পর ডিফল্ট করা যাবে।');
  await prisma.$transaction([
    prisma.partnerPayoutAccount.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } }),
    prisma.partnerPayoutAccount.update({ where: { id }, data: { isDefault: true } }),
  ]);
  return ok({ id });
}

export async function removeAccount(userId: string, id: string): Promise<FlowResult<{ id: string }>> {
  const prisma = getPrisma();
  const acc = await prisma.partnerPayoutAccount.findFirst({ where: { id, userId, removedAt: null } });
  if (!acc) return fail(404, 'NOT_FOUND', 'অ্যাকাউন্ট পাওয়া যায়নি।');
  const inFlight = await prisma.partnerPayout.count({
    where: { accountId: id, status: 'READY', batch: { status: { in: ['APPROVED', 'EXPORTED'] } } },
  });
  if (inFlight > 0) return fail(409, 'IN_USE', 'এই অ্যাকাউন্টে একটি পেআউট চলছে, শেষ হলে সরানো যাবে।');
  await prisma.partnerPayoutAccount.update({ where: { id }, data: { removedAt: new Date(), isDefault: false } });
  return ok({ id });
}

// ───────────────────────────── Admin ─────────────────────────────

export type AdminAccountView = AccountView & { userId: string; partnerName: string; sameNumberOnOthers: number };

export async function listForReview(status: 'PENDING' | 'APPROVED' | 'REJECTED' = 'PENDING'): Promise<AdminAccountView[]> {
  const prisma = getPrisma();
  const rows = await prisma.partnerPayoutAccount.findMany({ where: { status, removedAt: null }, orderBy: { createdAt: 'asc' }, take: 200 });
  const userIds = [...new Set(rows.map((r) => r.userId))];
  const [docs, techs, dupes] = await Promise.all([
    prisma.doctorProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, displayName: true } }),
    prisma.aiTechnicianProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, displayName: true } }),
    prisma.partnerPayoutAccount.groupBy({ by: ['numberHash'], where: { numberHash: { in: rows.map((r) => r.numberHash) }, removedAt: null }, _count: { userId: true } }),
  ]);
  const names = new Map<string, string>();
  for (const p of [...techs, ...docs]) if (p.displayName) names.set(p.userId, p.displayName);
  const dupCount = new Map(dupes.map((d) => [d.numberHash, d._count.userId]));
  return rows.map((r) => ({ ...view(r), userId: r.userId, partnerName: names.get(r.userId) ?? 'পার্টনার', sameNumberOnOthers: Math.max(0, (dupCount.get(r.numberHash) ?? 1) - 1) }));
}

export async function reviewAccount(
  actor: Actor,
  id: string,
  decision: 'APPROVE' | 'REJECT',
  note: string | null,
  now: Date = new Date(),
): Promise<FlowResult<{ id: string; status: string }>> {
  const prisma = getPrisma();
  const acc = await prisma.partnerPayoutAccount.findUnique({ where: { id } });
  if (!acc || acc.removedAt) return fail(404, 'NOT_FOUND', 'অ্যাকাউন্ট পাওয়া যায়নি।');
  if (acc.status !== 'PENDING') return fail(409, 'ALREADY_REVIEWED', 'এই অ্যাকাউন্ট আগেই দেখা হয়েছে।');
  if (decision === 'REJECT' && !note?.trim()) return fail(422, 'REASON_REQUIRED', 'ফেরত দিতে কারণ লিখতে হবে।');

  const settings = await getSettings();
  const status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  await prisma.$transaction(async (tx) => {
    const hasDefault = decision === 'APPROVE' && (await tx.partnerPayoutAccount.count({ where: { userId: acc.userId, isDefault: true, status: 'APPROVED', removedAt: null } })) > 0;
    await tx.partnerPayoutAccount.update({
      where: { id },
      data: {
        status,
        reviewNote: note?.trim() || null,
        reviewedByAdminId: actor.id,
        reviewedAt: now,
        // Money may reach a newly approved account only after the cooling-off period.
        usableFrom: decision === 'APPROVE' ? new Date(now.getTime() + settings.accountWaitHours * 3_600_000) : null,
        isDefault: decision === 'APPROVE' && !hasDefault,
      },
    });
    await audit(tx, actor, `payout.account.${decision.toLowerCase()}`, { type: 'PartnerPayoutAccount', id }, { status: acc.status }, { status, last4: acc.last4, method: acc.method }, note ?? undefined);
  });
  return ok({ id, status });
}

/** Only the payment-file export may call this. The full number never goes to a screen. */
export function revealNumber(acc: Pick<PartnerPayoutAccount, 'numberEnc'>): string {
  return decryptAccountNumber(acc.numberEnc, key());
}
