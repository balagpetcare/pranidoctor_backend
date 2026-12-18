/** In-memory InstantStore for tests and local development. Enforces the same transition table as the database store. */
import { canTransitionConsultation, type ConsultationStatus } from './consultation-state.js';
import type { InstantConsultation, InstantStore, NewInstantConsultation } from './instant-service.js';

export class InMemoryInstantStore implements InstantStore {
  private readonly rows = new Map<string, InstantConsultation>();
  private seq = 0;

  async createPending(input: NewInstantConsultation): Promise<InstantConsultation> {
    this.seq += 1;
    const row: InstantConsultation = { id: `c${this.seq}`, status: 'PENDING_PAYMENT', respondBy: null, createdAt: new Date(), ...input,
      intakeSpeciesCode: input.speciesCode ?? null, intakeOfferingId: input.offeringId ?? null };
    this.rows.set(row.id, row);
    return { ...row };
  }

  async get(id: string): Promise<InstantConsultation | null> {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }

  async getByMerchantTransactionId(merchantTransactionId: string): Promise<InstantConsultation | null> {
    for (const r of this.rows.values()) if (r.merchantTransactionId === merchantTransactionId) return { ...r };
    return null;
  }

  private move(id: string, to: ConsultationStatus, patch: Partial<InstantConsultation> = {}): InstantConsultation | null {
    const r = this.rows.get(id);
    if (!r || !canTransitionConsultation(r.status, to)) return null;
    const next: InstantConsultation = { ...r, ...patch, status: to };
    this.rows.set(id, next);
    return { ...next };
  }

  async markPaid(id: string, _gatewayTransactionId: string | null, respondBy: Date): Promise<InstantConsultation | null> {
    return this.move(id, 'AWAITING_DOCTOR', { respondBy });
  }

  async payFromWallet(id: string, respondBy: Date): Promise<InstantConsultation | null> {
    return this.markPaid(id, null, respondBy);
  }

  async markPaymentFailed(id: string): Promise<InstantConsultation | null> {
    return this.move(id, 'PAYMENT_FAILED');
  }

  async accept(id: string, doctorUserId: string, now: Date): Promise<InstantConsultation | null> {
    const r = this.rows.get(id);
    if (!r || r.doctorUserId !== doctorUserId || r.respondBy === null || now.getTime() >= r.respondBy.getTime()) return null;
    return this.move(id, 'IN_PROGRESS');
  }

  async decline(id: string, doctorUserId: string): Promise<InstantConsultation | null> {
    const r = this.rows.get(id);
    if (!r || r.doctorUserId !== doctorUserId) return null;
    return this.move(id, 'DOCTOR_DECLINED');
  }

  async expireOverdue(now: Date): Promise<InstantConsultation[]> {
    const out: InstantConsultation[] = [];
    for (const r of [...this.rows.values()]) {
      if (r.status === 'AWAITING_DOCTOR' && r.respondBy !== null && now.getTime() >= r.respondBy.getTime()) {
        const moved = this.move(r.id, 'EXPIRED');
        if (moved) out.push(moved);
      }
    }
    return out;
  }

  async listRefundsDue(): Promise<InstantConsultation[]> {
    return [...this.rows.values()]
      .filter(r => ['DOCTOR_DECLINED', 'EXPIRED', 'REFUND_PENDING'].includes(r.status))
      .map(r => ({ ...r }));
  }

  async markRefundedToWallet(id: string): Promise<InstantConsultation | null> {
    const r = this.rows.get(id);
    if (!r) return null;
    if (r.status === 'REFUNDED') return { ...r };
    if (r.status !== 'REFUND_PENDING') {
      if (!this.move(id, 'REFUND_PENDING')) return null;
    }
    return this.move(id, 'REFUNDED');
  }

  async listForDoctor(doctorUserId: string): Promise<InstantConsultation[]> {
    return [...this.rows.values()]
      .filter((r) => r.doctorUserId === doctorUserId && r.status !== 'PENDING_PAYMENT' && r.status !== 'PAYMENT_FAILED')
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
      .map((r) => ({ ...r }));
  }

  async listForPatient(patientUserId: string): Promise<InstantConsultation[]> {
    return [...this.rows.values()]
      .filter((r) => r.patientUserId === patientUserId)
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
      .map((r) => ({ ...r }));
  }

  async listAwaitingForDoctor(doctorUserId: string, now: Date): Promise<InstantConsultation[]> {
    return [...this.rows.values()]
      .filter((r) => r.doctorUserId === doctorUserId && r.status === 'AWAITING_DOCTOR' && r.respondBy !== null && now.getTime() < r.respondBy.getTime())
      .map((r) => ({ ...r }));
  }
}
