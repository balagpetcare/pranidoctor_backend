/**
 * Prisma-backed call store. Same contract as InMemoryCallStore; used by the server.
 * Optimistic concurrency: update only succeeds when the stored version matches.
 */
import { getPrisma } from '../../../shared/database/prisma.js';
import { CallError, type CallRecord, type CallStore } from './call-service.js';
import type { CallStatus } from './call-state.js';

const OPEN_STATUSES: CallStatus[] = ['RINGING', 'ACCEPTED', 'ACTIVE'];
const INCLUDE = { events: { orderBy: { occurredAt: 'asc' } } } as const;

type EventRow = { type: string; actorUserId: string | null; occurredAt: Date };
type CallRow = {
  id: string;
  consultationId: string;
  roomName: string;
  mode: string;
  status: CallStatus;
  patientUserId: string;
  doctorUserId: string;
  initiatedByUserId: string;
  joinedUserIds: string[];
  ringStartedAt: Date;
  activeAt: Date | null;
  lastHeartbeatAt: Date | null;
  endedAt: Date | null;
  durationSeconds: number | null;
  version: number;
  events: EventRow[];
};

function toRecord(r: CallRow): CallRecord {
  return {
    id: r.id,
    consultationId: r.consultationId,
    roomName: r.roomName,
    mode: r.mode as CallRecord['mode'],
    status: r.status,
    patientUserId: r.patientUserId,
    doctorUserId: r.doctorUserId,
    initiatedByUserId: r.initiatedByUserId,
    joinedUserIds: r.joinedUserIds,
    ringStartedAt: r.ringStartedAt,
    activeAt: r.activeAt,
    lastHeartbeatAt: r.lastHeartbeatAt,
    endedAt: r.endedAt,
    durationSeconds: r.durationSeconds,
    version: r.version,
    events: r.events.map((e) => ({
      type: e.type,
      ...(e.actorUserId ? { actorUserId: e.actorUserId } : {}),
      at: e.occurredAt,
    })),
  };
}

function scalars(c: CallRecord) {
  return {
    consultationId: c.consultationId,
    roomName: c.roomName,
    mode: c.mode,
    status: c.status,
    patientUserId: c.patientUserId,
    doctorUserId: c.doctorUserId,
    initiatedByUserId: c.initiatedByUserId,
    joinedUserIds: c.joinedUserIds,
    ringStartedAt: c.ringStartedAt,
    activeAt: c.activeAt,
    endedAt: c.endedAt,
    durationSeconds: c.durationSeconds,
    version: c.version,
  };
}

/** Events from index `from` onward (earlier ones are already stored). */
function eventRows(events: CallRecord['events'], from: number): EventRow[] {
  return events.slice(from).map((e) => ({
    type: e.type,
    actorUserId: e.actorUserId ?? null,
    occurredAt: e.at,
  }));
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}

export class PrismaCallStore implements CallStore {
  async insert(call: CallRecord) {
    const prisma = getPrisma();
    await prisma.telemedVideoCall.create({
      data: {
        id: call.id,
        ...scalars(call),
        lastHeartbeatAt: call.lastHeartbeatAt,
        events: { create: eventRows(call.events, 0) },
      },
    });
  }

  async get(id: string) {
    const row = await getPrisma().telemedVideoCall.findUnique({ where: { id }, include: INCLUDE });
    return row ? toRecord(row) : null;
  }

  async update(call: CallRecord, expectedVersion: number, heartbeatBefore?: Date) {
    const prisma = getPrisma();
    await prisma.$transaction(async (tx) => {
      const stored = await tx.telemedVideoCallEvent.count({ where: { callId: call.id } });
      const res = await tx.telemedVideoCall.updateMany({
        where: {
          id: call.id,
          version: expectedVersion,
          ...(heartbeatBefore ? { OR: [{ lastHeartbeatAt: null }, { lastHeartbeatAt: { lte: heartbeatBefore } }] } : {}),
        },
        data: scalars(call),
      });
      if (res.count !== 1) throw new CallError('CONFLICT', 'Call changed concurrently');
      const fresh = eventRows(call.events, stored);
      if (fresh.length > 0) {
        await tx.telemedVideoCallEvent.createMany({
          data: fresh.map((e) => ({ ...e, callId: call.id })),
        });
      }
    });
  }

  async touchHeartbeat(id: string, at: Date) {
    await getPrisma().telemedVideoCall.updateMany({
      where: {
        id,
        status: { in: ['ACCEPTED', 'ACTIVE'] },
        OR: [{ lastHeartbeatAt: null }, { lastHeartbeatAt: { lt: at } }],
      },
      data: { lastHeartbeatAt: at },
    });
  }

  async findOpenForConsultation(consultationId: string) {
    const row = await getPrisma().telemedVideoCall.findFirst({
      where: { consultationId, status: { in: OPEN_STATUSES } },
      include: INCLUDE,
      orderBy: { ringStartedAt: 'desc' },
    });
    return row ? toRecord(row) : null;
  }

  async findOpenForDoctor(doctorUserId: string, excludeConsultationId: string) {
    const row = await getPrisma().telemedVideoCall.findFirst({
      where: { doctorUserId, consultationId: { not: excludeConsultationId }, status: { in: OPEN_STATUSES } },
      include: INCLUDE,
      orderBy: { ringStartedAt: 'desc' },
    });
    return row ? toRecord(row) : null;
  }

  async findByRoom(roomName: string) {
    const row = await getPrisma().telemedVideoCall.findUnique({ where: { roomName }, include: INCLUDE });
    return row ? toRecord(row) : null;
  }

  async listRingingFor(userId: string) {
    const rows = await getPrisma().telemedVideoCall.findMany({
      where: {
        status: 'RINGING',
        initiatedByUserId: { not: userId },
        OR: [{ patientUserId: userId }, { doctorUserId: userId }],
      },
      include: INCLUDE,
    });
    return rows.map(toRecord);
  }

  async listAllRinging() {
    const rows = await getPrisma().telemedVideoCall.findMany({ where: { status: 'RINGING' }, include: INCLUDE });
    return rows.map(toRecord);
  }

  async listAllAnswered() {
    const rows = await getPrisma().telemedVideoCall.findMany({ where: { status: { in: ['ACCEPTED', 'ACTIVE'] } }, include: INCLUDE });
    return rows.map(toRecord);
  }

  /** true the first time an event id is seen; false for a replay. */
  async markWebhookSeen(eventId: string) {
    try {
      await getPrisma().telemedWebhookSeen.create({ data: { eventId } });
      return true;
    } catch (err) {
      if (isUniqueViolation(err)) return false;
      throw err;
    }
  }
}
