/**
 * Consultation source for calls: an existing service request (booking).
 * Patient = customer's user, doctor = the assigned doctor's user. The service request id is the consultation id.
 */
import { getPrisma } from '../../../shared/database/prisma.js';
import type { ConsultationRef } from './call-service.js';
import type { ConsultationLookup, InMemoryConsultationLookup } from './calls.routes.js';

/** Statuses in which a doctor and customer may talk. */
const CALLABLE_STATUSES = new Set(['ACCEPTED', 'ASSIGNED', 'IN_PROGRESS']);

export class ServiceRequestConsultationLookup implements ConsultationLookup {
  async get(id: string): Promise<ConsultationRef | null> {
    const sr = await getPrisma().serviceRequest.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        customer: { select: { userId: true } },
        assignedDoctor: { select: { userId: true } },
      },
    });
    if (!sr || !sr.assignedDoctor) return null;
    return {
      id: sr.id,
      status: CALLABLE_STATUSES.has(sr.status) ? 'IN_PROGRESS' : sr.status,
      patientUserId: sr.customer.userId,
      doctorUserId: sr.assignedDoctor.userId,
    };
  }
}

/** Dev seeds first, then the real service requests. */
export class CompositeConsultationLookup implements ConsultationLookup {
  constructor(
    private readonly memory: InMemoryConsultationLookup,
    private readonly db: ConsultationLookup,
  ) {}

  async get(id: string): Promise<ConsultationRef | null> {
    return (await this.memory.get(id)) ?? (await this.db.get(id));
  }

  put(c: ConsultationRef): void {
    this.memory.put(c);
  }
}

/** Telemedicine consultations (instant/scheduled). IN_PROGRESS is the only status in which a call may start. */
export class TelemedConsultationLookup implements ConsultationLookup {
  async get(id: string): Promise<ConsultationRef | null> {
    const c = await getPrisma().telemedConsultation.findUnique({
      where: { id },
      select: { id: true, status: true, patientUserId: true, doctorUserId: true },
    });
    return c ? { id: c.id, status: c.status, patientUserId: c.patientUserId, doctorUserId: c.doctorUserId } : null;
  }
}

/** Tries each lookup in order and returns the first match. */
export class FirstMatchLookup implements ConsultationLookup {
  constructor(private readonly lookups: readonly ConsultationLookup[]) {}

  async get(id: string): Promise<ConsultationRef | null> {
    for (const l of this.lookups) {
      const found = await l.get(id);
      if (found) return found;
    }
    return null;
  }
}
