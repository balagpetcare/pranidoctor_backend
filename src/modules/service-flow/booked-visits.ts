import type { Busy } from './schedule.rules.js';
import type { Prisma, ProviderKind, ServiceRequestStatus } from '../../generated/prisma/index.js';

const ACTIVE_STATUSES: ServiceRequestStatus[] = ['PENDING', 'ACCEPTED', 'ASSIGNED', 'IN_PROGRESS'];
const DAY_MS = 86_400_000;

/** Time a provider has already given to home, clinic and other booked services. */
export async function bookedVisits(
  db: Pick<Prisma.TransactionClient, 'serviceRequest'>,
  ref: { kind: ProviderKind; providerId: string }, from: Date, to: Date, defaultMinutes: number,
): Promise<Busy[]> {
  const rows = await db.serviceRequest.findMany({
    where: {
      status: { in: ACTIVE_STATUSES },
      scheduledStart: { not: null, gte: new Date(from.getTime() - DAY_MS), lt: to },
      OR: [
        ref.kind === 'DOCTOR' ? { assignedDoctorId: ref.providerId } : { assignedTechnicianId: ref.providerId },
        { offering: { providerId: ref.providerId, kind: ref.kind } },
      ],
    },
    select: { scheduledStart: true, scheduledEnd: true },
  });
  return rows.map((r) => ({
    start: r.scheduledStart!,
    end: r.scheduledEnd ?? new Date(r.scheduledStart!.getTime() + defaultMinutes * 60_000),
  }));
}

export const overlaps = (busy: readonly Busy[], start: Date, end: Date): boolean =>
  busy.some((b) => b.start < end && b.end > start);
