/**
 * Call lifecycle service for telemedicine consultations.
 * Authorisation: only the two participants of a consultation can act. Tokens are issued only for ACCEPTED/ACTIVE calls.
 * Persistence is behind CallStore so the Prisma implementation (later) and the in-memory one share the same rules.
 */
import { assertCallTransition, callDurationSeconds, type CallStatus } from './call-state.js';
import { createTelemedCallToken, telemedRoomName, type LiveKitServerConfig } from './call-token.js';
import type { LiveKitWebhookEvent } from './livekit-webhook.js';

export type CallMode = 'AUDIO' | 'VIDEO';

export const MAX_CALL_DURATION_SECONDS = 15 * 60;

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
  lastHeartbeatAt: Date | null;
  endedAt: Date | null;
  durationSeconds: number | null;
  version: number;
  events: { type: string; actorUserId?: string | undefined; at: Date }[];
};

export interface CallStore {
  insert(call: CallRecord): Promise<void>;
  get(id: string): Promise<CallRecord | null>;
  /** Optimistic update: fails if version changed since read. */
  update(call: CallRecord, expectedVersion: number, heartbeatBefore?: Date): Promise<void>;
  /** Persist heartbeats across server instances without changing the call version. */
  touchHeartbeat(id: string, at: Date): Promise<void>;
  findOpenForConsultation(consultationId: string): Promise<CallRecord | null>;
  /** Any other call (any consultation) this doctor is currently ringing/accepted/active on — used to show a "busy" signal
   *  at call time instead of blocking booking/chat. */
  findOpenForDoctor(doctorUserId: string, excludeConsultationId: string): Promise<CallRecord | null>;
  findByRoom(roomName: string): Promise<CallRecord | null>;
  /** Calls still ringing that this user can answer (not the ones they started). */
  listRingingFor(userId: string): Promise<CallRecord[]>;
  /** All calls still ringing (for the timeout sweep). */
  listAllRinging(): Promise<CallRecord[]>;
  /** Calls that were answered but not finished yet (for the stale-call sweep). */
  listAllAnswered(): Promise<CallRecord[]>;
  markWebhookSeen(eventId: string): Promise<boolean>;
}

export class CallError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = 'CallError';
  }
}

export type ConsultationRef = { id: string; status: string; patientUserId: string; doctorUserId: string };

/** Called once when a call reaches its final state (ended, missed, rejected, cancelled, failed). */
export type CallFinishedHook = (call: CallRecord) => Promise<void>;
/** Called once when a new call starts ringing (used to send the phone alert to the other side). */
export type CallRingingHook = (call: CallRecord) => Promise<void>;

export class CallService {
  constructor(
    private readonly store: CallStore,
    private readonly cfg: LiveKitServerConfig,
    private readonly newId: () => string,
    private readonly now: () => Date = () => new Date(),
    private readonly onFinished?: CallFinishedHook,
    private readonly onRinging?: CallRingingHook,
  ) {}

  private async touch(callId: string) {
    await this.store.touchHeartbeat(callId, this.now());
  }

  /** Tells the chat that the call is over. Never lets a chat problem break call handling. */
  private async emitFinished(call: CallRecord): Promise<void> {
    if (!this.onFinished) return;
    try {
      await this.onFinished(call);
    } catch {
      // The call itself is already finished; the chat entry is best effort.
    }
  }

  private participant(call: { patientUserId: string; doctorUserId: string }, userId: string): 'PATIENT' | 'DOCTOR' {
    if (userId === call.patientUserId) return 'PATIENT';
    if (userId === call.doctorUserId) return 'DOCTOR';
    throw new CallError('NOT_PARTICIPANT', 'Not a participant of this consultation');
  }

  private async enforceMaxDuration(call: CallRecord): Promise<CallRecord> {
    if (call.status !== 'ACTIVE' || !call.activeAt || this.now().getTime() - call.activeAt.getTime() < MAX_CALL_DURATION_SECONDS * 1000) return call;
    try {
      const next = await this.mutate(call.id, (c) => {
        if (c.status === 'ACTIVE' && c.activeAt && this.now().getTime() - c.activeAt.getTime() >= MAX_CALL_DURATION_SECONDS * 1000) this.finish(c, undefined, 'MAX_DURATION');
      });
      if (isFinal(next.status)) await this.emitFinished(next);
      return next;
    } catch { return (await this.store.get(call.id)) ?? call; }
  }

  private async mutate(id: string, fn: (c: CallRecord) => void, heartbeatBefore?: Date): Promise<CallRecord> {
    const current = await this.store.get(id);
    if (!current) throw new CallError('NOT_FOUND', 'Call not found');
    const next: CallRecord = { ...current, events: [...current.events], joinedUserIds: [...current.joinedUserIds], version: current.version + 1 };
    fn(next);
    await this.store.update(next, current.version, heartbeatBefore);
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
    // One live call at a time per doctor, across ALL of their consultations/chats. Being already engaged with
    // another patient's booking/chat does not block this; only an actual ongoing call does.
    const doctorBusy = await this.store.findOpenForDoctor(consultation.doctorUserId, consultation.id);
    if (doctorBusy) throw new CallError('DOCTOR_BUSY', 'The doctor is already on another call right now');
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
      lastHeartbeatAt: null,
      endedAt: null,
      durationSeconds: null,
      version: 0,
      events: [{ type: 'RINGING', actorUserId: initiatorUserId, at }],
    };
    await this.store.insert(call);
    if (this.onRinging) {
      try {
        await this.onRinging(call);
      } catch {
        // The phone alert is best effort; the call itself already exists and the app also polls.
      }
    }
    return call;
  }

  async respond(args: { callId: string; userId: string; accept: boolean }): Promise<CallRecord> {
    const call = await this.store.get(args.callId);
    if (!call) throw new CallError('NOT_FOUND', 'Call not found');
    this.participant(call, args.userId);
    if (args.userId === call.initiatedByUserId) throw new CallError('NOT_CALLEE', 'The caller cannot answer their own call');
    const next = await this.mutate(args.callId, (c) => {
      const target: CallStatus = args.accept ? 'ACCEPTED' : 'REJECTED';
      assertCallTransition(c.status, target);
      c.status = target;
      if (!args.accept) c.endedAt = this.now();
      c.events.push({ type: target, actorUserId: args.userId, at: this.now() });
    });
    if (args.accept) await this.touch(next.id);
    else await this.emitFinished(next);
    return next;
  }

  async cancel(args: { callId: string; userId: string }): Promise<CallRecord> {
    const call = await this.store.get(args.callId);
    if (!call) throw new CallError('NOT_FOUND', 'Call not found');
    if (args.userId !== call.initiatedByUserId) throw new CallError('NOT_CALLER', 'Only the caller can cancel');
    // Hanging up is always allowed: already finished -> nothing to do; answered meanwhile -> it is a normal hang-up.
    if (isFinal(call.status)) return call;
    if (call.status !== 'RINGING') return this.end({ callId: call.id, userId: args.userId });
    const next = await this.mutate(args.callId, (c) => {
      assertCallTransition(c.status, 'CANCELLED');
      c.status = 'CANCELLED';
      c.endedAt = this.now();
      c.events.push({ type: 'CANCELLED', actorUserId: args.userId, at: c.endedAt });
    });
    await this.emitFinished(next);
    return next;
  }

  /** Marks a missed call when ringing is not answered within the configured timeout. */
  async expireRinging(args: { callId: string; ringTimeoutSeconds: number }): Promise<CallRecord | null> {
    const call = await this.store.get(args.callId);
    if (!call || call.status !== 'RINGING') return null;
    if (this.now().getTime() - call.ringStartedAt.getTime() < args.ringTimeoutSeconds * 1000) return null;
    const next = await this.mutate(args.callId, (c) => {
      assertCallTransition(c.status, 'MISSED');
      c.status = 'MISSED';
      c.endedAt = this.now();
      c.events.push({ type: 'MISSED', at: c.endedAt });
    });
    await this.emitFinished(next);
    return next;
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

  /**
   * Ends answered calls that nobody has looked at for `graceSeconds`. A client polls the call every few seconds while
   * its call screen is open, so silence means both apps are gone (crash, no network, app killed) and the call must not
   * block new calls or keep ringing on the other side. Returns how many were closed.
   */
  async sweepStale(graceSeconds: number): Promise<number> {
    let closed = 0;
    const nowMs = this.now().getTime();
    for (const call of await this.store.listAllAnswered()) {
      const current = await this.enforceMaxDuration(call);
      if (current.status !== call.status) continue;
      const acceptedAt = [...current.events].reverse().find((e) => e.type === 'ACCEPTED')?.at.getTime() ?? current.ringStartedAt.getTime();
      const baseline = Math.max(current.lastHeartbeatAt?.getTime() ?? 0, acceptedAt);
      if (nowMs - baseline < graceSeconds * 1000) continue;
      try {
        const next = await this.mutate(call.id, (c) => {
          if (c.status === 'ACTIVE') {
            assertCallTransition(c.status, 'ENDED');
            this.finish(c, undefined, 'STALE_HEARTBEAT');
          } else if (c.status === 'ACCEPTED') {
            assertCallTransition(c.status, 'FAILED');
            c.status = 'FAILED';
            c.endedAt = this.now();
            c.durationSeconds = 0;
            c.events.push({ type: 'FAILED', at: c.endedAt });
          }
        }, new Date(nowMs - graceSeconds * 1000));
        if (isFinal(next.status)) {
          closed += 1;
          await this.emitFinished(next);
        }
      } catch {
        // Changed concurrently (someone ended it); nothing to do.
      }
    }
    return closed;
  }

  /** A participant reports that its app is connected to the media room. Both reported -> the call is ACTIVE. */
  async markJoined(args: { callId: string; userId: string }): Promise<CallRecord> {
    const call = await this.store.get(args.callId);
    if (!call) throw new CallError('NOT_FOUND', 'Call not found');
    this.participant(call, args.userId);
    if (isFinal(call.status) || call.status === 'RINGING') return call;
    await this.touch(call.id);
    if (call.joinedUserIds.includes(args.userId) && call.status === 'ACTIVE') return call;
    return this.mutate(args.callId, (c) => {
      if (!c.joinedUserIds.includes(args.userId)) {
        c.joinedUserIds.push(args.userId);
        c.events.push({ type: 'JOINED', actorUserId: args.userId, at: this.now() });
      }
      if (c.status === 'ACCEPTED' && [c.patientUserId, c.doctorUserId].every((u) => c.joinedUserIds.includes(u))) {
        assertCallTransition(c.status, 'ACTIVE');
        c.status = 'ACTIVE';
        c.activeAt = this.now();
        c.events.push({ type: 'ACTIVE', at: c.activeAt });
      }
    });
  }

  async incoming(userId: string): Promise<CallRecord[]> {
    return this.store.listRingingFor(userId);
  }

  /** Participant-checked read. Other users get NOT_PARTICIPANT, not the call's existence. */
  async get(args: { callId: string; userId: string }): Promise<CallRecord> {
    const call = await this.store.get(args.callId);
    if (!call) throw new CallError('NOT_FOUND', 'Call not found');
    this.participant(call, args.userId);
    const current = await this.enforceMaxDuration(call);
    if (current.status !== call.status) return current;
    if (current.status === 'ACCEPTED' || current.status === 'ACTIVE') await this.touch(current.id);
    return current;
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
    // Hanging up is idempotent and always allowed for a participant.
    if (isFinal(call.status)) return call;
    if (call.status === 'RINGING') {
      return args.userId === call.initiatedByUserId
        ? this.cancel({ callId: call.id, userId: args.userId })
        : this.respond({ callId: call.id, userId: args.userId, accept: false });
    }
    const next = await this.mutate(args.callId, (c) => {
      assertCallTransition(c.status, 'ENDED');
      this.finish(c, args.userId);
    });
    await this.emitFinished(next);
    return next;
  }

  private finish(c: CallRecord, actor?: string, reason?: string) {
    c.status = 'ENDED';
    c.endedAt = this.now();
    c.durationSeconds = callDurationSeconds(c.activeAt, c.endedAt);
    c.events.push({ type: reason ?? 'ENDED', actorUserId: actor, at: c.endedAt });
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
      case 'room_finished': {
        const next = await this.mutate(call.id, (c) => {
          if (c.status === 'ACCEPTED' || c.status === 'ACTIVE') this.finish(c, undefined, 'ROOM_FINISHED');
        });
        if (next.status === 'ENDED' && call.status !== 'ENDED') await this.emitFinished(next);
        return 'APPLIED';
      }
      default:
        return 'IGNORED';
    }
  }
}

const FINAL: readonly CallStatus[] = ['ENDED', 'REJECTED', 'CANCELLED', 'MISSED', 'FAILED'];
/** true when the call can no longer change. */
export function isFinal(status: CallStatus): boolean {
  return FINAL.includes(status);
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
  async update(call: CallRecord, expectedVersion: number, heartbeatBefore?: Date) {
    const cur = this.calls.get(call.id);
    if (!cur || cur.version !== expectedVersion ||
      (heartbeatBefore && cur.lastHeartbeatAt && cur.lastHeartbeatAt > heartbeatBefore)) {
      throw new CallError('CONFLICT', 'Call changed concurrently');
    }
    this.calls.set(call.id, { ...call, lastHeartbeatAt: cur.lastHeartbeatAt });
  }
  async touchHeartbeat(id: string, at: Date) {
    const call = this.calls.get(id);
    if (call && (call.status === 'ACCEPTED' || call.status === 'ACTIVE') &&
      (!call.lastHeartbeatAt || call.lastHeartbeatAt < at)) {
      this.calls.set(id, { ...call, lastHeartbeatAt: at });
    }
  }
  async findOpenForConsultation(consultationId: string) {
    return [...this.calls.values()].find((c) => c.consultationId === consultationId && ['RINGING', 'ACCEPTED', 'ACTIVE'].includes(c.status)) ?? null;
  }
  async findOpenForDoctor(doctorUserId: string, excludeConsultationId: string) {
    return [...this.calls.values()].find((c) => c.doctorUserId === doctorUserId && c.consultationId !== excludeConsultationId
      && ['RINGING', 'ACCEPTED', 'ACTIVE'].includes(c.status)) ?? null;
  }
  async listAllRinging() {
    return [...this.calls.values()].filter((c) => c.status === 'RINGING');
  }
  async listAllAnswered() {
    return [...this.calls.values()].filter((c) => c.status === 'ACCEPTED' || c.status === 'ACTIVE');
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
