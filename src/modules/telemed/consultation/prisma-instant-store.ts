import { enqueueInboxPush } from '../../push/inbox-push.queue.js';
import { storeTelemedNotice, telemedNoticeId } from '../notifications/telemed-notice.js';
/**
 * Prisma-backed InstantStore. Every transition is a guarded updateMany inside a transaction, so two
 * concurrent callers can never both win, and each transition writes an audit event and (for money) a balanced journal.
 */
import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { paymentCaptureJournal, poishaToBdt, refundToWalletJournal, walletCaptureJournal, type Journal } from '../ledger/journal.js';
import type { ConsultationStatus } from './consultation-state.js';
import { InstantError, type InstantConsultation, type InstantStore, type NewInstantConsultation } from './instant-service.js';

type Tx = Prisma.TransactionClient;

const INCLUDE = { payment: { select: { id: true, merchantTransactionId: true } } } as const;

type Row = {
  id: string;
  mode: 'INSTANT' | 'SCHEDULED';
  patientUserId: string;
  doctorUserId: string;
  status: ConsultationStatus;
  feePoisha: bigint;
  responseWindowSeconds: number;
  respondBy: Date | null;
  intakeAnimalId: string | null;
  intakeAnimalType: string | null;
  intakeProblem: string | null;
  intakeSpeciesCode: string | null;
  intakeOfferingId: string | null;
  createdAt: Date;
  payment: { id: string; merchantTransactionId: string } | null;
};

function toView(r: Row): InstantConsultation {
  return {
    id: r.id,
    mode: r.mode,
    patientUserId: r.patientUserId,
    doctorUserId: r.doctorUserId,
    status: r.status,
    feePoisha: r.feePoisha,
    responseWindowSeconds: r.responseWindowSeconds,
    respondBy: r.respondBy,
    intakeAnimalId: r.intakeAnimalId,
    intakeAnimalType: r.intakeAnimalType,
    intakeProblem: r.intakeProblem ?? '',
    intakeSpeciesCode: r.intakeSpeciesCode,
    intakeOfferingId: r.intakeOfferingId,
    merchantTransactionId: r.payment?.merchantTransactionId ?? '',
    createdAt: r.createdAt,
  };
}

async function event(tx: Tx, consultationId: string, from: ConsultationStatus | null, to: ConsultationStatus, actorUserId: string | null, reason: string | null): Promise<void> {
  await tx.telemedConsultationEvent.create({ data: { consultationId, fromStatus: from, toStatus: to, actorUserId, reason } });
}

async function writeJournal(tx: Tx, journalId: string, journal: Journal, paymentId: string, consultationId: string): Promise<void> {
  const already = await tx.telemedLedgerEntry.count({ where: { journalId } });
  if (already > 0) return;
  for (const line of journal.lines) {
    await tx.telemedLedgerEntry.create({
      data: { journalId, account: line.account, debitPoisha: line.debitPoisha, creditPoisha: line.creditPoisha, memo: line.memo ?? null, paymentId, consultationId },
    });
  }
}

async function reload(tx: Tx, id: string): Promise<InstantConsultation | null> {
  const r = await tx.telemedConsultation.findUnique({ where: { id }, include: INCLUDE });
  return r ? toView(r as unknown as Row) : null;
}

export class PrismaInstantStore implements InstantStore {
  async createPending(input: NewInstantConsultation): Promise<InstantConsultation> {
    const prisma = getPrisma();
    return prisma.$transaction(async (tx) => {
      const created = await tx.telemedConsultation.create({
        data: {
          mode: 'INSTANT',
          status: 'PENDING_PAYMENT',
          patientUserId: input.patientUserId,
          doctorUserId: input.doctorUserId,
          feePoisha: input.feePoisha,
          responseWindowSeconds: input.responseWindowSeconds,
          intakeAnimalId: input.intakeAnimalId,
          intakeAnimalType: input.intakeAnimalType,
          intakeProblem: input.intakeProblem,
          intakeSpeciesCode: input.speciesCode ?? null,
          intakeOfferingId: input.offeringId ?? null,
          payment: {
            create: {
              customerUserId: input.patientUserId,
              provider: input.provider,
              merchantTransactionId: input.merchantTransactionId,
              amountPoisha: input.feePoisha,
              idempotencyKey: `instant:${input.merchantTransactionId}`,
            },
          },
        },
        include: INCLUDE,
      });
      await event(tx, created.id, null, 'PENDING_PAYMENT', input.patientUserId,
        input.offeringId ? 'instant offering:' + input.offeringId : 'instant request created');
      return toView(created as unknown as Row);
    });
  }

  async get(id: string): Promise<InstantConsultation | null> {
    const r = await getPrisma().telemedConsultation.findUnique({ where: { id }, include: INCLUDE });
    return r ? toView(r as unknown as Row) : null;
  }

  async getByMerchantTransactionId(merchantTransactionId: string): Promise<InstantConsultation | null> {
    const r = await getPrisma().telemedConsultation.findFirst({ where: { payment: { merchantTransactionId } }, include: INCLUDE });
    return r ? toView(r as unknown as Row) : null;
  }

  async markPaid(id: string, gatewayTransactionId: string | null, respondBy: Date): Promise<InstantConsultation | null> {
    return getPrisma().$transaction(async (tx) => {
      const current = await tx.telemedConsultation.findUnique({ where: { id }, select: { mode: true } });
      const scheduled = current?.mode === 'SCHEDULED';
      const res = await tx.telemedConsultation.updateMany({
        where: { id, status: 'PENDING_PAYMENT' },
        data: scheduled ? { status: 'SCHEDULED' } : { status: 'AWAITING_DOCTOR', respondBy },
      });
      if (res.count === 0) return null;
      const c = await tx.telemedConsultation.findUniqueOrThrow({ where: { id }, include: { payment: true } });
      if (!c.payment) throw new Error('Consultation has no payment row');
      await tx.telemedPayment.update({
        where: { id: c.payment.id },
        data: { status: 'CAPTURED', capturedAt: new Date(), gatewayTransactionId },
      });
      await writeJournal(tx, `capture:${c.payment.id}`, paymentCaptureJournal(c.feePoisha), c.payment.id, id);
      await event(tx, id, 'PENDING_PAYMENT', scheduled ? 'SCHEDULED' : 'AWAITING_DOCTOR', null, 'payment verified');
      return reload(tx, id);
    });
  }

  async payFromWallet(id: string, respondBy: Date): Promise<InstantConsultation | null> {
    return getPrisma().$transaction(async (tx) => {
      const c = await tx.telemedConsultation.findUnique({ where: { id }, include: { payment: true } });
      if (!c?.payment || c.payment.provider !== 'WALLET' || c.status !== 'PENDING_PAYMENT') return null;
      const changed = await tx.telemedConsultation.updateMany({
        where: { id, status: 'PENDING_PAYMENT' },
        data: { status: 'AWAITING_DOCTOR', respondBy },
      });
      if (!changed.count) return null;
      const amount = new Prisma.Decimal(poishaToBdt(c.feePoisha));
      const account = await tx.walletAccount.upsert({
        where: { userId: c.patientUserId }, create: { userId: c.patientUserId }, update: {},
      });
      const debit = await tx.walletAccount.updateMany({
        where: { id: account.id, balanceBdt: { gte: amount } },
        data: { balanceBdt: { decrement: amount } },
      });
      if (!debit.count) throw new InstantError('INSUFFICIENT_WALLET');
      const after = await tx.walletAccount.findUniqueOrThrow({ where: { id: account.id } });
      await tx.walletTransaction.create({ data: {
        accountId: account.id, kind: 'DEBIT', reason: 'PAYMENT', amountBdt: amount,
        balanceAfterBdt: after.balanceBdt, idempotencyKey: `telemed-walletpay:${id}`,
        note: `Online consultation ${id}`,
      } });
      await tx.telemedPayment.update({ where: { id: c.payment.id }, data: { status: 'CAPTURED', capturedAt: new Date() } });
      await writeJournal(tx, `capture:${c.payment.id}`, walletCaptureJournal(c.feePoisha), c.payment.id, id);
      await event(tx, id, 'PENDING_PAYMENT', 'AWAITING_DOCTOR', c.patientUserId, 'wallet payment captured');
      return reload(tx, id);
    });
  }

  async markPaymentFailed(id: string): Promise<InstantConsultation | null> {
    return getPrisma().$transaction(async (tx) => {
      const res = await tx.telemedConsultation.updateMany({ where: { id, status: 'PENDING_PAYMENT' }, data: { status: 'PAYMENT_FAILED' } });
      if (res.count === 0) return null;
      await tx.telemedPayment.updateMany({ where: { consultationId: id, status: 'INITIATED' }, data: { status: 'FAILED' } });
      await event(tx, id, 'PENDING_PAYMENT', 'PAYMENT_FAILED', null, 'payment failed at gateway');
      return reload(tx, id);
    });
  }

  async accept(id: string, doctorUserId: string, now: Date): Promise<InstantConsultation | null> {
    const result = await getPrisma().$transaction(async (tx) => {
      const profile = await tx.doctorProfile.findUnique({ where: { userId: doctorUserId }, select: { id: true } });
      if (!profile) return null;
      const presence = await tx.providerPresence.findUnique({
        where: { kind_providerId: { kind: 'DOCTOR', providerId: profile.id } },
        select: { activeEmergencyRequestId: true, emergencyEnabled: true },
      });
      if (!presence?.emergencyEnabled) return null;
      if (presence.activeEmergencyRequestId) {
        const lockedId = presence.activeEmergencyRequestId.startsWith('telemed:')
          ? presence.activeEmergencyRequestId.slice('telemed:'.length)
          : null;
        const locked = lockedId
          ? await tx.telemedConsultation.findUnique({ where: { id: lockedId }, select: { status: true } })
          : null;
        const openCall = lockedId
          ? await tx.telemedVideoCall.findFirst({
              where: { consultationId: lockedId, status: { in: ['RINGING', 'ACCEPTED', 'ACTIVE'] } },
              select: { id: true },
            })
          : null;
        // Live means consultation is IN_PROGRESS and has an open call. No wall-clock guess:
        // call lifecycle is source of truth for crash recovery.
        if (locked?.status !== 'IN_PROGRESS' || !openCall) {
          await tx.providerPresence.updateMany({
            where: { kind: 'DOCTOR', providerId: profile.id, activeEmergencyRequestId: presence.activeEmergencyRequestId },
            data: { activeEmergencyRequestId: null },
          });
        }
      }
      const locked = await tx.providerPresence.updateMany({
        where: { kind: 'DOCTOR', providerId: profile.id, emergencyEnabled: true, activeEmergencyRequestId: null },
        data: { activeEmergencyRequestId: `telemed:${id}` },
      });
      if (!locked.count) return null;
      const res = await tx.telemedConsultation.updateMany({
        where: { id, doctorUserId, status: 'AWAITING_DOCTOR', respondBy: { gt: now } },
        data: { status: 'IN_PROGRESS', acceptedAt: now },
      });
      if (res.count === 0) {
        await tx.providerPresence.updateMany({
          where: { kind: 'DOCTOR', providerId: profile.id, activeEmergencyRequestId: `telemed:${id}` },
          data: { activeEmergencyRequestId: null },
        });
        return null;
      }
      await event(tx, id, 'AWAITING_DOCTOR', 'IN_PROGRESS', doctorUserId, 'doctor accepted');
      const patient = await tx.telemedConsultation.findUniqueOrThrow({ where: { id }, select: { patientUserId: true } });
      await storeTelemedNotice(tx, 'consultation_accepted', id, patient.patientUserId);
      return reload(tx, id);
    });
    if (result) await enqueueInboxPush(telemedNoticeId('consultation_accepted', id));
    return result;
  }

  async decline(id: string, doctorUserId: string): Promise<InstantConsultation | null> {
    return getPrisma().$transaction(async (tx) => {
      const res = await tx.telemedConsultation.updateMany({ where: { id, doctorUserId, status: 'AWAITING_DOCTOR' }, data: { status: 'DOCTOR_DECLINED' } });
      if (res.count === 0) return null;
      await event(tx, id, 'AWAITING_DOCTOR', 'DOCTOR_DECLINED', doctorUserId, 'doctor declined');
      await tx.providerPresence.updateMany({
        where: { kind: 'DOCTOR', activeEmergencyRequestId: `telemed:${id}` },
        data: { activeEmergencyRequestId: null },
      });
      return reload(tx, id);
    });
  }

  async expireOverdue(now: Date): Promise<InstantConsultation[]> {
    const prisma = getPrisma();
    const due = await prisma.telemedConsultation.findMany({
      where: { status: 'AWAITING_DOCTOR', respondBy: { lte: now } },
      select: { id: true },
      take: 200,
    });
    const out: InstantConsultation[] = [];
    for (const { id } of due) {
      const moved = await prisma.$transaction(async (tx) => {
        const res = await tx.telemedConsultation.updateMany({ where: { id, status: 'AWAITING_DOCTOR', respondBy: { lte: now } }, data: { status: 'EXPIRED' } });
        if (res.count === 0) return null;
        await event(tx, id, 'AWAITING_DOCTOR', 'EXPIRED', null, 'doctor did not respond in time');
        await tx.providerPresence.updateMany({
          where: { kind: 'DOCTOR', activeEmergencyRequestId: `telemed:${id}` },
          data: { activeEmergencyRequestId: null },
        });
        return reload(tx, id);
      });
      if (moved) out.push(moved);
    }
    return out;
  }

  async listRefundsDue(): Promise<InstantConsultation[]> {
    const rows = await getPrisma().telemedConsultation.findMany({
      where: { mode: 'INSTANT', status: { in: ['DOCTOR_DECLINED', 'EXPIRED', 'REFUND_PENDING'] } },
      include: INCLUDE, orderBy: { updatedAt: 'asc' }, take: 100,
    });
    return rows.map(r => toView(r as unknown as Row));
  }

  async markRefundedToWallet(id: string): Promise<InstantConsultation | null> {
    const result = await getPrisma().$transaction(async (tx) => {
      const c = await tx.telemedConsultation.findUnique({ where: { id }, include: { payment: true } });
      if (!c) return null;
      if (c.status === 'REFUNDED') return reload(tx, id);
      if (!c.payment) throw new Error('Consultation has no payment row');

      if (c.status === 'DOCTOR_DECLINED' || c.status === 'EXPIRED') {
        const step = await tx.telemedConsultation.updateMany({ where: { id, status: c.status }, data: { status: 'REFUND_PENDING' } });
        if (step.count === 1) await event(tx, id, c.status, 'REFUND_PENDING', null, 'refund to wallet');
      }
      const fin = await tx.telemedConsultation.updateMany({ where: { id, status: 'REFUND_PENDING' }, data: { status: 'REFUNDED', cancelledAt: new Date() } });
      if (fin.count === 0) return reload(tx, id);
      await tx.telemedPayment.update({ where: { id: c.payment.id }, data: { status: 'REFUNDED' } });
      await writeJournal(tx, `refund:${c.payment.id}`, refundToWalletJournal(c.feePoisha), c.payment.id, id);
      await event(tx, id, 'REFUND_PENDING', 'REFUNDED', null, 'credited to customer wallet');
      await storeTelemedNotice(tx, 'wallet_refund', id, c.patientUserId);
      return reload(tx, id);
    });
    if (result?.status === 'REFUNDED') await enqueueInboxPush(telemedNoticeId('wallet_refund', id));
    return result;
  }

  async listForDoctor(doctorUserId: string): Promise<InstantConsultation[]> {
    const rows = await getPrisma().telemedConsultation.findMany({
      where: { doctorUserId, mode: 'INSTANT', status: { notIn: ['PENDING_PAYMENT', 'PAYMENT_FAILED'] } },
      include: INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => toView(r as unknown as Row));
  }

  async listForPatient(patientUserId: string): Promise<InstantConsultation[]> {
    const rows = await getPrisma().telemedConsultation.findMany({
      where: { patientUserId, mode: 'INSTANT' },
      include: INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => toView(r as unknown as Row));
  }

  async listAwaitingForDoctor(doctorUserId: string, now: Date): Promise<InstantConsultation[]> {
    const rows = await getPrisma().telemedConsultation.findMany({
      where: { doctorUserId, status: 'AWAITING_DOCTOR', respondBy: { gt: now } },
      include: INCLUDE,
      orderBy: { respondBy: 'asc' },
      take: 50,
    });
    return rows.map((r) => toView(r as unknown as Row));
  }
}
