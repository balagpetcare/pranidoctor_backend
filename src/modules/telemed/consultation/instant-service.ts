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
import type { PaymentGatewayAdapter } from '../payments/gateway.js';

export type InstantConsultation = {
  id: string;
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
};

/** Persistence port. Every transition method is atomic and returns null when the row was not in the expected state. */
export interface InstantStore {
  createPending(input: NewInstantConsultation): Promise<InstantConsultation>;
  get(id: string): Promise<InstantConsultation | null>;
  getByMerchantTransactionId(merchantTransactionId: string): Promise<InstantConsultation | null>;
  /** PENDING_PAYMENT -> AWAITING_DOCTOR, sets respondBy, records the capture. */
  markPaid(id: string, gatewayTransactionId: string | null, respondBy: Date): Promise<InstantConsultation | null>;
  /** PENDING_PAYMENT -> PAYMENT_FAILED. */
  markPaymentFailed(id: string): Promise<InstantConsultation | null>;
  /** AWAITING_DOCTOR -> IN_PROGRESS for this doctor, only while respondBy is in the future. */
  accept(id: string, doctorUserId: string, now: Date): Promise<InstantConsultation | null>;
  /** AWAITING_DOCTOR -> DOCTOR_DECLINED for this doctor. */
  decline(id: string, doctorUserId: string): Promise<InstantConsultation | null>;
  /** AWAITING_DOCTOR with respondBy <= now -> EXPIRED. Returns the rows that were expired. */
  expireOverdue(now: Date): Promise<InstantConsultation[]>;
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

export type DoctorOffer = { available: boolean; feePoisha: bigint };

export interface DoctorDirectory {
  /** Instant-consultation offer of this doctor, or null when the doctor does not offer it. */
  getInstantOffer(doctorUserId: string): Promise<DoctorOffer | null>;
}

export type AnimalSummary = { ownerUserId: string; label: string };

export interface AnimalDirectory {
  /** Owner and display label of the animal, or null when it does not exist or is deleted. */
  getSummary(animalId: string): Promise<AnimalSummary | null>;
  /** Display label of a species from the catalog, or null when the code is unknown or inactive. */
  getSpeciesLabel(speciesCode: string): Promise<string | null>;
}

export type InstantErrorCode =
  | IntakeError
  | 'ANIMAL_TYPE_INVALID'
  | 'DOCTOR_UNAVAILABLE'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'PAYMENT_AMOUNT_MISMATCH'
  | 'NOT_AWAITING_DOCTOR';

export class InstantError extends Error {
  constructor(public readonly code: InstantErrorCode, message?: string) {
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

export type RequestResult = { consultationId: string; redirectUrl: string; feePoisha: bigint };

export class InstantConsultationService {
  constructor(private readonly deps: InstantDeps) {}

  async request(args: {
    patientUserId: string;
    doctorUserId: string;
    problem: string;
    animalId: string | null;
    /** Species code from the catalog, used only when no registered animal is chosen. */
    animalSpeciesCode: string | null;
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

    let intakeAnimalType: string | null = summary?.label ?? null;
    if (summary === null && args.animalSpeciesCode !== null) {
      intakeAnimalType = await this.deps.animals.getSpeciesLabel(args.animalSpeciesCode);
      if (intakeAnimalType === null) throw new InstantError('ANIMAL_TYPE_INVALID');
    }

    const offer = await this.deps.doctors.getInstantOffer(args.doctorUserId);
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
      provider: this.deps.gateway.provider,
    });

    const init = await this.deps.gateway.initialize({
      merchantTransactionId: created.merchantTransactionId,
      amountPoisha: created.feePoisha,
      currency: 'BDT',
      customerId: created.patientUserId,
      description: 'Online consultation',
    });
    return { consultationId: created.id, redirectUrl: init.redirectUrl, feePoisha: created.feePoisha };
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
    if (verified.amountPoisha !== current.feePoisha || verified.currency !== 'BDT') {
      throw new InstantError('PAYMENT_AMOUNT_MISMATCH');
    }
    assertConsultationTransition(current.status, 'AWAITING_DOCTOR');
    const respondBy = responseDeadline(this.deps.now(), current.responseWindowSeconds);
    const paid = await this.deps.store.markPaid(current.id, verified.gatewayTransactionId ?? null, respondBy);
    return paid ?? ((await this.deps.store.get(current.id)) ?? current);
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
    const accepted = await this.deps.store.accept(c.id, args.doctorUserId, this.deps.now());
    if (!accepted) throw new InstantError('NOT_AWAITING_DOCTOR');
    return accepted;
  }

  async decline(args: { consultationId: string; doctorUserId: string }): Promise<InstantConsultation> {
    const c = await this.deps.store.get(args.consultationId);
    if (!c) throw new InstantError('NOT_FOUND');
    if (c.doctorUserId !== args.doctorUserId) throw new InstantError('FORBIDDEN');
    const declined = await this.deps.store.decline(c.id, args.doctorUserId);
    if (!declined) throw new InstantError('NOT_AWAITING_DOCTOR');
    await this.refundToWallet(declined, 'Doctor declined');
    return (await this.deps.store.get(c.id)) ?? declined;
  }

  /** Expires overdue requests and refunds each to the customer's wallet. Returns how many were expired. */
  async sweepExpired(): Promise<number> {
    const expired = await this.deps.store.expireOverdue(this.deps.now());
    for (const c of expired) await this.refundToWallet(c, 'Doctor did not respond in time');
    return expired.length;
  }

  /** What the customer sees before paying: whether the doctor can take an instant case, the fee and the wait limit. */
  async offer(doctorUserId: string): Promise<{ available: boolean; feePoisha: bigint; responseWindowSeconds: number } | null> {
    const o = await this.deps.doctors.getInstantOffer(doctorUserId);
    if (!o) return null;
    return { available: o.available, feePoisha: o.feePoisha, responseWindowSeconds: await this.deps.responseWindowSeconds() };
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
