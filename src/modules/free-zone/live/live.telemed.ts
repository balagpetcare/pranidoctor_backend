/**
 * Free Zone ↔ telemedicine glue.
 *
 * A Free Zone treatment runs on a fee-free telemedicine consultation. While the farmer is on the doctor's
 * call (entry.onCall) a video call may start as usual; once the treatment is pending (the window closed or
 * the doctor moved on) it is text only. Calls already ringing or active are not affected: the call router
 * checks the consultation only when a new call starts.
 */
import { getPrisma } from '../../../shared/database/prisma.js';
import type { ConsultationRef } from '../../telemed/calls/call-service.js';
import type { ConsultationLookup } from '../../telemed/calls/calls.routes.js';

export const FREE_ZONE_TEXT_ONLY = 'FREE_ZONE_TEXT_ONLY';

/** Wraps the call router's lookup so a pending Free Zone treatment cannot start a new call. */
export function freeZoneCallGuard(inner: ConsultationLookup): ConsultationLookup {
  return {
    async get(id: string): Promise<ConsultationRef | null> {
      const ref = await inner.get(id);
      if (!ref || ref.status !== 'IN_PROGRESS') return ref;
      try {
        const entry = await getPrisma().freeZoneLiveEntry.findUnique({ where: { consultationId: id }, select: { status: true, onCall: true } });
        if (entry && entry.status === 'CONNECTED' && !entry.onCall) return { ...ref, status: FREE_ZONE_TEXT_ONLY };
      } catch {
        // Free Zone tables missing (migration not applied): behave as before.
      }
      return ref;
    },
    ...(inner.put ? { put: (c: ConsultationRef) => inner.put?.(c) } : {}),
  };
}

/** True when the consultation belongs to a Free Zone treatment (rated inside the Free Zone instead). */
export async function isFreeZoneConsultation(consultationId: string): Promise<boolean> {
  try {
    return (await getPrisma().freeZoneLiveEntry.count({ where: { consultationId } })) > 0;
  } catch {
    return false;
  }
}
