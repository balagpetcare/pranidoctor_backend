/**
 * Call lifecycle service for telemedicine consultations.
 * Authorisation: only the two participants of a consultation can act. Tokens are issued only for ACCEPTED/ACTIVE calls.
 * Persistence is behind CallStore so the Prisma implementation (later) and the in-memory one share the same rules.
 */
import { assertCallTransition, callDurationSeconds, type CallStatus } from './call-state.js';
import { createTelemedCallToken, telemedRoomName, type LiveKitServerConfig } from './call-token.js';
import type { LiveKitWebhookEvent } from './livekit-webhook.js';

export type CallMode = 'AUDIO' | 'VIDEO';

export type CallRecord = {
  id: string;
  consultationId: string;
  roomName: string;
  mode: CallMode;
  status: CallStatus;
  patientUserId: string;
  doctorUserId: string;
  initiatedByUserId: string;
  joinedUserIds: string[];
  ringStartedAt: Date;
  activeAt: Date | null;
  endedAt: Date | null;
  durationSeconds: number | null;
  version: number;
  events: { type: string; actorUserId?: string | undefined; at: Date }[];
};

export interface CallStore {
  insert(call: CallRecord): Promise<void>;
  get(id: string): Promise<CallRecord | null>;
  /** Optimistic update: fails if version changed since read. */
  update(call: CallRecord, expectedVersion: number): Promise<void>;
  findOpenForConsultation(consultationId: string): Promise<CallRecord | null>;
  findByRoom(roomName: string): Promise<CallRecord | null>;
  /** Calls still ringing that this user can answer (not the ones they started). */
  listRingingFor(userId: string): Promise<CallRecord[]>;
  /** All calls still ringing (for the timeout sweep). */
  listAllRinging(): Promise<CallRecord[]>;
  markWebhookSeen(eventId: string): Promise<boolean>;
}

export class CallError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'CallError';
  }
}

export type ConsultationRef = { id: string; status: string; patientUserId: string; doctorUserId: string };

export class CallService {
  constructor(
    private readonly store: CallStore,
    private readonly cfg: LiveKitServerConfig,
    private readonly newId: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private participant(call: { patientUserId: string; doctorUserId: string }, userId: string): 'PATIENT' | 'DOCTOR' {
    if (userId === call.patientUserId) return 'PATIENT';
    if (userId === call.doctorUserId) return 'DOCTOR';
    throw new CallError('NOT_PARTICIPANT', 'Not a participant of this consultation');
  }

  private async mutate(id: string, fn: (c: CallRecord) => void): Promise<CallRecord> {
    const current = await this.store.get(id);
    if (!current) throw new CallError('NOT_FOUND', 'Call not found');
    const next: CallRecord = { ...current, events: [...current.events], joinedUserIds: [...current.joinedUserIds], version: current.version + 1 };
    fn(next);
    await this.store.update(next, current.version);
    return next;
  }

  async start(args: { consultation: ConsultationRef; initiatorUserId: string; mode: CallMode }): Promise<CallRecord> {
    const { consultation, initiatorUserId, mode } = args;
    this.participant(consultation, initiatorUserId);
    if (consultation.status !== 'IN_PROGRESS') {
      throw new CallError('CONSULTATION_NOT_ACTIVE', 'Calls are allowed only while the consultation is in progress');
    }
    const open = await this.store.findOpenForConsultation(consultation.id);
    if (open) throw new CallError('CALL_ALREADY_OPEN', 'A call is already ringing or active');
    const id = this.newId();
    const at = this.now();
    const call: CallRecord = {
      id,
      consultationId: consultation.id,
      roomName: telemedRoomName(id),
      mode,
      status: 'RINGING',
      patientUserId: consultation.patientUserId,
      doctorUserId: consultation.doctorUserId,
      initiatedByUserId: initiatorUserId,
      joinedUserIds: [],
      ringStartedAt: at,
      activeAt: null,
      endedAt: null,
      durationSeconds: null,
      version: 0,
      events: [{ type: 'RINGING', actorUserId: initiatorUserId, at }],
    };
    await this.store.insert(call);
    return call;
  }

  async respond(args: { callId: string; userId: string; accept: boolean }): Promise<CallRecord> {
    const call = await this.store.get(args.callId);
    if (!call) throw new CallError('NOT_FOUND', 'Call not found');
    this.participant(call, args.userId);
    if (args.userId === call.initiatedByUserId) throw new CallError('NOT_CALLEE', 'The caller cannot answer their own call');
    return this.mutate(args.callId, (c) => {
      const target: CallStatus = args.accept ? 'ACCEPTED' : 'REJECTED';
      assertCallTransition(c.status, target);
      c.status = target;
      c.events.push({ type: target, actorUserId: args.userId, at: this.now() });
    });
  }

  async cancel(args: { callId: string; userId: string }): Promise<CallRecord> {
    const call = await this.store.get(args.callId);
    if (!call) throw new CallError('NOT_FOUND', 'Call not found');
    if (args.userId !== call.initiatedByUserId) throw new CallError('NOT_CALLER', 'Only the caller can cancel');
    return this.mutate(args.callId, (c) => {
      assertCallTransition(c.status, 'CANCELLED');
      c.status = 'CANCELLED';
      c.endedAt = this.now();
      c.events.push({ type: 'CANCELLED', actorUserId: args.userId, at: c.endedAt });
    });
  }

  /** Marks a missed call when ringing is not answered within the configured timeout. */
  async expireRinging(args: { callId: string; ringTimeoutSeconds: number }): Promise<CallRecord | null> {
    const call = await this.store.get(args.callId);
    if (!call || call.status !== 'RINGING') return null;
    if (this.now().getTime() - call.ringStartedAt.getTime() < args.ringTimeoutSeconds * 1000) return null;
    return this.mutate(args.callId, (c) => {
      assertCallTransition(c.status, 'MISSED');
      c.status = 'MISSED';
      c.endedAt = this.now();
      c.events.push({ type: 'MISSED', at: c.endedAt });
    });
  }

  /** Marks every ringing call past its timeout as MISSED. Returns how many changed. */
  async sweepRinging(ringTimeoutSeconds: number): Promise<number> {
    let changed = 0;
    for (const call of await this.store.listAllRinging()) {
      const missed = await this.expireRinging({ callId: call.id, ringTimeoutSeconds });
      if (missed) changed += 1;
    }
    return changed;
  }

  async incoming(userId: string): Promise<CallRecord[]> {
    return this.store.listRingingFor(userId);
  }

  /** Participant-checked read. Other users get NOT_PARTICIPANT, not the call's existence. */
  async get(args: { callId: string; userId: string }): Promise<CallRecord> {
    const call = await this.store.get(args.callId);
    if (!call) throw new CallError('NOT_FOUND', 'Call not found');
    this.participant(call, args.userId);
    return call;
  }

  async issueToken(args: { callId: string; userId: string; displayName: string; ttlSeconds: number }) {
    const call = await this.store.get(args.callId);
    if (!call) throw new CallError('NOT_FOUND', 'Call not found');
    this.participant(call, args.userId);
    if (call.status !== 'ACCEPTED' && call.status !== 'ACTIVE') {
      throw new CallError('CALL_NOT_JOINABLE', 'The call has not been accepted');
    }
    const { token, expiresAt } = await createTelemedCallToken(this.cfg, {
      room: call.roomName,
      userId: args.userId,
      displayName: args.displayName,
      ttlSeconds: args.ttlSeconds,
      nowSeconds: Math.floor(this.now().getTime() / 1000),
    });
    return { url: this.cfg.url, room: call.roomName, token, expiresAt };
  }

  async end(args: { callId: string; userId: string }): Promise<CallRecord> {
    const call = await this.store.get(args.callId);
    if (!call) throw new CallError('NOT_FOUND', 'Call not found');
    this.participant(call, args.userId);
    return this.mutate(args.callId, (c) => {
      assertCallTransition(c.status, 'ENDED');
      this.finish(c, args.userId);
    });
  }

  private finish(c: CallRecord, actor?: string) {
    c.status = 'ENDED';
    c.endedAt = this.now();
    c.durationSeconds = callDurationSeconds(c.activeAt, c.endedAt);
    c.events.push({ type: 'ENDED', actorUserId: actor, at: c.endedAt });
  }

  /** Applies a verified LiveKit webhook. Idempotent per event id. */
  async applyWebhook(event: LiveKitWebhookEvent): Promise<'APPLIED' | 'DUPLICATE' | 'UNKNOWN_ROOM' | 'IGNORED'> {
    if (event.id && !(await this.store.markWebhookSeen(event.id))) return 'DUPLICATE';
    const roomName = event.room?.name;
    const call = roomName ? await this.store.findByRoom(roomName) : null;
    if (!call) return 'UNKNOWN_ROOM';
    const identity = event.participant?.identity;
    const userId = identity?.startsWith('u_') ? identity.slice(2) : undefined;
    switch (event.event) {
      case 'participant_joined':
        if (!userId) return 'IGNORED';
        await this.mutate(call.id, (c) => {
          if (!c.joinedUserIds.includes(userId)) c.joinedUserIds.push(userId);
          c.events.push({ type: 'JOINED', actorUserId: userId, at: this.now() });
          if (c.status === 'ACCEPTED' && c.patientUserId && c.doctorUserId && [c.patientUserId, c.doctorUserId].every((u) => c.joinedUserIds.includes(u))) {
            assertCallTransition(c.status, 'ACTIVE');
            c.status = 'ACTIVE';
            c.activeAt = this.now();
            c.events.push({ type: 'ACTIVE', at: c.activeAt });
          }
        });
        return 'APPLIED';
      case 'participant_left':
        if (!userId) return 'IGNORED';
        await this.mutate(call.id, (c) => {
          c.joinedUserIds = c.joinedUserIds.filter((u) => u !== userId);
          c.events.push({ type: 'LEFT', actorUserId: userId, at: this.now() });
        });
        return 'APPLIED';
      case 'room_finished':
        await this.mutate(call.id, (c) => {
          if (c.status === 'ACCEPTED' || c.status === 'ACTIVE') this.finish(c);
        });
        return 'APPLIED';
      default:
        return 'IGNORED';
    }
  }
}

export class InMemoryCallStore implements CallStore {
  private calls = new Map<string, CallRecord>();
  private seen = new Set<string>();
  async insert(call: CallRecord) {
    this.calls.set(call.id, call);
  }
  async get(id: string) {
    return this.calls.get(id) ?? null;
  }
  async update(call: CallRecord, expectedVersion: number) {
    const cur = this.calls.get(call.id);
    if (!cur || cur.version !== expectedVersion) throw new CallError('CONFLICT', 'Call changed concurrently');
    this.calls.set(call.id, call);
  }
  async findOpenForConsultation(consultationId: string) {
    return [...this.calls.values()].find((c) => c.consultationId === consultationId && ['RINGING', 'ACCEPTED', 'ACTIVE'].includes(c.status)) ?? null;
  }
  async listAllRinging() {
    return [...this.calls.values()].filter((c) => c.status === 'RINGING');
  }
  async listRingingFor(userId: string) {
    return [...this.calls.values()].filter((c) => c.status === 'RINGING' && c.initiatedByUserId !== userId && (c.patientUserId === userId || c.doctorUserId === userId));
  }
  async findByRoom(roomName: string) {
    return [...this.calls.values()].find((c) => c.roomName === roomName) ?? null;
  }
  async markWebhookSeen(eventId: string) {
    if (this.seen.has(eventId)) return false;
    this.seen.add(eventId);
    return true;
  }
}
