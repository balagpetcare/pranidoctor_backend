/**
 * Instant (emergency) consultation service. Orchestrates intake, payment, doctor response and expiry.
 * All I/O is behind ports so the rules are testable without a database or a real gateway.
 *
 * Owner decisions (2026-12-12):
 * - Customer pays first; the doctor is notified only after the payment is verified server-side.
 * - If the doctor does not accept within the response window, the consultation expires and the full
 *   amount is credited to the customer's wallet. No refund ever goes back through the gateway.
 * - The animal is optional.
 */
import { assertConsultationTransition, type ConsultationStatus } from './consultation-state.js';
import {
  responseDeadline,
  validateInstantIntake,
  walletCreditKey,
  type IntakeError,
} from './instant-rules.js';
import { GatewayNotConfiguredError, type PaymentGatewayAdapter } from '../payments/gateway.js';

export type InstantConsultation = {
  id: string;
  mode?: 'INSTANT' | 'SCHEDULED';
  patientUserId: string;
  doctorUserId: string;
  status: ConsultationStatus;
  feePoisha: bigint;
  responseWindowSeconds: number;
  respondBy: Date | null;
  intakeAnimalId: string | null;
  /** Human label for the doctor: the registered animal (name, species) or the chosen species. */
  intakeAnimalType: string | null;
  intakeProblem: string;
  intakeSpeciesCode?: string | null;
  intakeOfferingId?: string | null;
  merchantTransactionId: string;
  /** When the request was made. Absent only in fixtures. */
  createdAt?: Date | null;
};

export type NewInstantConsultation = {
  patientUserId: string;
  doctorUserId: string;
  feePoisha: bigint;
  responseWindowSeconds: number;
  intakeAnimalId: string | null;
  intakeAnimalType: string | null;
  intakeProblem: string;
  merchantTransactionId: string;
  /** Gateway that will take the payment, for the payment row (e.g. EPS, FAKE). */
  provider: string;
  offeringId?: string;
  speciesCode?: string | null;
};

/** Persistence port. Every transition method is atomic and returns null when the row was not in the expected state. */
export interface InstantStore {
  createPending(input: NewInstantConsultation): Promise<InstantConsultation>;
  get(id: string): Promise<InstantConsultation | null>;
  getByMerchantTransactionId(merchantTransactionId: string): Promise<InstantConsultation | null>;
  /** PENDING_PAYMENT -> AWAITING_DOCTOR, sets respondBy, records the capture. */
  markPaid(id: string, gatewayTransactionId: string | null, respondBy: Date): Promise<InstantConsultation | null>;
  /** Atomically debit the customer's wallet and activate the pending consultation. */
  payFromWallet(id: string, respondBy: Date): Promise<InstantConsultation | null>;
  /** PENDING_PAYMENT -> PAYMENT_FAILED. */
  markPaymentFailed(id: string): Promise<InstantConsultation | null>;
  /** AWAITING_DOCTOR -> IN_PROGRESS for this doctor, only while respondBy is in the future. */
  accept(id: string, doctorUserId: string, now: Date): Promise<InstantConsultation | null>;
  /** AWAITING_DOCTOR -> DOCTOR_DECLINED for this doctor. */
  decline(id: string, doctorUserId: string): Promise<InstantConsultation | null>;
  /** AWAITING_DOCTOR with respondBy <= now -> EXPIRED. Returns the rows that were expired. */
  expireOverdue(now: Date): Promise<InstantConsultation[]>;
  /** Paid instant requests awaiting an idempotent wallet refund. */
  listRefundsDue(): Promise<InstantConsultation[]>;
  /** DOCTOR_DECLINED or EXPIRED -> REFUND_PENDING -> REFUNDED, with the wallet refund journal. Idempotent. */
  markRefundedToWallet(id: string): Promise<InstantConsultation | null>;
  listAwaitingForDoctor(doctorUserId: string, now: Date): Promise<InstantConsultation[]>;
  /** The customer's own instant consultations, newest first. */
  listForPatient(patientUserId: string): Promise<InstantConsultation[]>;
  /** The doctor's own instant consultations that were paid for, newest first. */
  listForDoctor(doctorUserId: string): Promise<InstantConsultation[]>;
}

export interface WalletPort {
  /** Credits the wallet. The same key never credits twice. */
  credit(args: { userId: string; amountPoisha: bigint; idempotencyKey: string; note: string }): Promise<{ duplicate: boolean }>;
}

export type DoctorOffer = { available: boolean; feePoisha: bigint; reason?: string };

export interface DoctorDirectory {
  /** Instant-consultation offer of this doctor, or null when the doctor does not offer it. */
  getInstantOffer(doctorUserId: string, offeringId?: string, speciesCode?: string | null): Promise<DoctorOffer | null>;
}

export type AnimalSummary = { ownerUserId: string; label: string; speciesCode: string };
export type DiscoveryAnimalChoice = {
  code: string;
  labelBn: string;
  labelEn: string;
  bookingSpecies: string;
  group?: string;
  imageKey?: string | null;
};

export interface AnimalDirectory {
  /** Owner and display label of the animal, or null when it does not exist or is deleted. */
  getSummary(animalId: string): Promise<AnimalSummary | null>;
  /** Display label of a species from the catalog, or null when the code is unknown or inactive. */
  getSpeciesLabel(speciesCode: string): Promise<string | null>;
  listSpecies?(): Promise<DiscoveryAnimalChoice[]>;
}

export type InstantErrorCode =
  | IntakeError
  | 'ANIMAL_TYPE_INVALID'
  | 'DOCTOR_UNAVAILABLE'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'PAYMENT_AMOUNT_MISMATCH'
  | 'INSUFFICIENT_WALLET'
  | 'NOT_AWAITING_DOCTOR';

export class InstantError extends Error {
  constructor(
    public readonly code: InstantErrorCode,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = 'InstantError';
  }
}

export type InstantDeps = {
  store: InstantStore;
  gateway: PaymentGatewayAdapter;
  wallet: WalletPort;
  doctors: DoctorDirectory;
  animals: AnimalDirectory;
  responseWindowSeconds: () => Promise<number>;
  now: () => Date;
  newMerchantTransactionId: () => string;
};

export type RequestResult = { consultationId: string; redirectUrl: string | null; returnUrl: string | null; feePoisha: bigint; status: ConsultationStatus };

export class InstantConsultationService {
  constructor(private readonly deps: InstantDeps) {}

  async request(args: {
    patientUserId: string;
    doctorUserId: string;
    problem: string;
    animalId: string | null;
    /** Species code from the catalog, used only when no registered animal is chosen. */
    animalSpeciesCode: string | null;
    offeringId?: string;
    payWith?: 'WALLET' | 'GATEWAY';
  }): Promise<RequestResult> {
    if (args.patientUserId === args.doctorUserId) throw new InstantError('FORBIDDEN');
    const summary = args.animalId === null ? null : await this.deps.animals.getSummary(args.animalId);
    const intakeError = validateInstantIntake({
      patientUserId: args.patientUserId,
      problem: args.problem,
      animalId: args.animalId,
      animalOwnerUserId: summary?.ownerUserId ?? null,
    });
    if (intakeError) throw new InstantError(intakeError);

    const speciesCode = summary?.speciesCode ?? args.animalSpeciesCode;
    if (!speciesCode) throw new InstantError('ANIMAL_TYPE_INVALID');
    let intakeAnimalType: string | null = summary?.label ?? null;
    if (summary === null) {
      intakeAnimalType = await this.deps.animals.getSpeciesLabel(speciesCode);
      if (intakeAnimalType === null) throw new InstantError('ANIMAL_TYPE_INVALID');
    }

    const offer = await this.deps.doctors.getInstantOffer(args.doctorUserId, args.offeringId, speciesCode);
    if (!offer || !offer.available || offer.feePoisha <= 0n) throw new InstantError('DOCTOR_UNAVAILABLE');

    const created = await this.deps.store.createPending({
      patientUserId: args.patientUserId,
      doctorUserId: args.doctorUserId,
      feePoisha: offer.feePoisha,
      responseWindowSeconds: await this.deps.responseWindowSeconds(),
      intakeAnimalId: args.animalId,
      intakeAnimalType,
      intakeProblem: args.problem.trim(),
      merchantTransactionId: this.deps.newMerchantTransactionId(),
      provider: args.payWith === 'WALLET' ? 'WALLET' : this.deps.gateway.provider,
      speciesCode,
      ...(args.offeringId ? { offeringId: args.offeringId } : {}),
    });

    if (args.payWith === 'WALLET') {
      let paid: InstantConsultation | null;
      try {
        paid = await this.deps.store.payFromWallet(created.id, responseDeadline(this.deps.now(), created.responseWindowSeconds));
      } catch (error) {
        if (error instanceof InstantError && error.code === 'INSUFFICIENT_WALLET') {
          await this.deps.store.markPaymentFailed(created.id);
        }
        throw error;
      }
      const result = await this.checkPaidAvailability(paid ?? created);
      return { consultationId: created.id, redirectUrl: null, returnUrl: null, feePoisha: created.feePoisha, status: result.status };
    }
    let init;
    try {
      init = await this.deps.gateway.initialize({
        merchantTransactionId: created.merchantTransactionId,
        amountPoisha: created.feePoisha,
        currency: 'BDT',
        customerId: created.patientUserId,
        description: 'Online consultation',
      });
    } catch (error) {
      if (error instanceof GatewayNotConfiguredError) await this.deps.store.markPaymentFailed(created.id);
      throw error;
    }
    return { consultationId: created.id, redirectUrl: init.redirectUrl, returnUrl: init.returnUrl ?? null,
      feePoisha: created.feePoisha, status: created.status };
  }

  /**
   * Called from the gateway return handler, webhook or reconciliation. Never trusts the caller: the payment is
   * verified server-to-server and the amount must match the fee. Safe to call repeatedly.
   */
  async applyPayment(merchantTransactionId: string): Promise<InstantConsultation> {
    const current = await this.deps.store.getByMerchantTransactionId(merchantTransactionId);
    if (!current) throw new InstantError('NOT_FOUND');
    if (current.status !== 'PENDING_PAYMENT') return current;

    const verified = await this.deps.gateway.verify(merchantTransactionId);
    if (verified.status === 'PENDING') return current;
    if (verified.status === 'FAILED') {
      return (await this.deps.store.markPaymentFailed(current.id)) ?? current;
    }
    if (verified.amountPoisha !== current.feePoisha || verified.currency !== 'BDT' ||
        verified.merchantTransactionId !== merchantTransactionId) {
      throw new InstantError('PAYMENT_AMOUNT_MISMATCH');
    }
    assertConsultationTransition(current.status, current.mode === 'SCHEDULED' ? 'SCHEDULED' : 'AWAITING_DOCTOR');
    const respondBy = responseDeadline(this.deps.now(), current.responseWindowSeconds);
    const paid = await this.deps.store.markPaid(current.id, verified.gatewayTransactionId ?? null, respondBy);
    return this.checkPaidAvailability(paid ?? ((await this.deps.store.get(current.id)) ?? current));
  }

  private async checkPaidAvailability(paid: InstantConsultation): Promise<InstantConsultation> {
    if (paid.status === 'AWAITING_DOCTOR') {
      const offer = await this.deps.doctors.getInstantOffer(paid.doctorUserId, paid.intakeOfferingId ?? undefined, paid.intakeSpeciesCode);
      if (!offer?.available) {
        const declined = await this.deps.store.decline(paid.id, paid.doctorUserId);
        if (declined) {
          await this.refundToWallet(declined, 'Doctor went offline before payment confirmation');
          return (await this.deps.store.get(paid.id)) ?? declined;
        }
      }
    }
    return paid;
  }

  /** The customer's app asks the server to re-check its own payment (for example after returning from the gateway page). */
  async verifyPayment(consultationId: string, userId: string): Promise<InstantConsultation> {
    const c = await this.deps.store.get(consultationId);
    if (!c || c.patientUserId !== userId) throw new InstantError('NOT_FOUND');
    return this.applyPayment(c.merchantTransactionId);
  }

  async accept(args: { consultationId: string; doctorUserId: string }): Promise<InstantConsultation> {
    const c = await this.deps.store.get(args.consultationId);
    if (!c) throw new InstantError('NOT_FOUND');
    if (c.doctorUserId !== args.doctorUserId) throw new InstantError('FORBIDDEN');
    const offer = await this.deps.doctors.getInstantOffer(c.doctorUserId, c.intakeOfferingId ?? undefined, c.intakeSpeciesCode);
    if (!offer?.available) throw new InstantError('DOCTOR_UNAVAILABLE');
    const accepted = await this.deps.store.accept(c.id, args.doctorUserId, this.deps.now());
    if (!accepted) throw await this.notAwaitingDoctor(c.id);
    return accepted;
  }

  private async notAwaitingDoctor(id: string): Promise<InstantError> {
    const current = await this.deps.store.get(id);
    const now = this.deps.now();
    const currentStatus = current?.status === 'AWAITING_DOCTOR' &&
            current.respondBy != null &&
            current.respondBy <= now
        ? 'EXPIRED'
        : current?.status ?? 'UNKNOWN';
    return new InstantError('NOT_AWAITING_DOCTOR', undefined, {
      currentStatus,
    });
  }

  async decline(args: { consultationId: string; doctorUserId: string }): Promise<InstantConsultation> {
    const c = await this.deps.store.get(args.consultationId);
    if (!c) throw new InstantError('NOT_FOUND');
    if (c.doctorUserId !== args.doctorUserId) throw new InstantError('FORBIDDEN');
    const declined = await this.deps.store.decline(c.id, args.doctorUserId);
    if (!declined) throw await this.notAwaitingDoctor(c.id);
    await this.refundToWallet(declined, 'Doctor declined');
    return (await this.deps.store.get(c.id)) ?? declined;
  }

  /** Expires overdue requests and refunds each to the customer's wallet. Returns how many were expired. */
  async sweepExpired(): Promise<number> {
    const expired = await this.deps.store.expireOverdue(this.deps.now());
    for (const c of await this.deps.store.listRefundsDue()) {
      try {
        await this.refundToWallet(c, 'Instant consultation cancelled or expired');
      } catch {
        // The durable status remains available for the next idempotent retry.
      }
    }
    return expired.length;
  }

  /** What the customer sees before paying: whether the doctor can take an instant case, the fee and the wait limit. */
  async offer(doctorUserId: string, offeringId?: string, speciesCode?: string | null): Promise<{ available: boolean; feePoisha: bigint; responseWindowSeconds: number; reason?: string } | null> {
    const o = await this.deps.doctors.getInstantOffer(doctorUserId, offeringId, speciesCode);
    if (!o) return null;
    return { available: o.available, feePoisha: o.feePoisha, responseWindowSeconds: await this.deps.responseWindowSeconds(),
      ...(o.reason ? { reason: o.reason } : {}) };
  }

  async species(): Promise<DiscoveryAnimalChoice[]> {
    return (await this.deps.animals.listSpecies?.()) ?? [];
  }

  /** A consultation as seen by its own customer or doctor. Anyone else gets NOT_FOUND so ids cannot be probed. */
  async view(consultationId: string, userId: string): Promise<InstantConsultation> {
    const c = await this.deps.store.get(consultationId);
    if (!c || (c.patientUserId !== userId && c.doctorUserId !== userId)) throw new InstantError('NOT_FOUND');
    return c;
  }

  /** Everything this customer has requested, so an ongoing or past consultation can always be found again. */
  async listMine(patientUserId: string): Promise<InstantConsultation[]> {
    return this.deps.store.listForPatient(patientUserId);
  }

  /** Paid consultations addressed to this doctor, so the doctor can find ongoing and past ones. */
  async listForDoctor(doctorUserId: string): Promise<InstantConsultation[]> {
    return this.deps.store.listForDoctor(doctorUserId);
  }

  async awaitingForDoctor(doctorUserId: string): Promise<InstantConsultation[]> {
    return this.deps.store.listAwaitingForDoctor(doctorUserId, this.deps.now());
  }

  /** Wallet first (idempotent), then record the refund. A crash between the two is repaired by calling this again. */
  async refundToWallet(c: InstantConsultation, note: string): Promise<void> {
    await this.deps.wallet.credit({
      userId: c.patientUserId,
      amountPoisha: c.feePoisha,
      idempotencyKey: walletCreditKey(c.id),
      note,
    });
    await this.deps.store.markRefundedToWallet(c.id);
  }
}
