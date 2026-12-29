import { createHash } from 'node:crypto';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';

import { CallError, CallService, InMemoryCallStore } from './call-service.js';
import { verifyLiveKitWebhook, WebhookVerificationError } from './livekit-webhook.js';

const cfg = { url: 'ws://localhost:7880', apiKey: 'devkey', apiSecret: 'secretsecretsecretsecretsecretsecret' };
const consultation = { id: 'cons1', status: 'IN_PROGRESS', patientUserId: 'pat', doctorUserId: 'doc' };

function makeService(start = new Date('2026-12-12T06:00:00Z')) {
  let clock = start;
  let n = 0;
  const store = new InMemoryCallStore();
  const svc = new CallService(store, cfg, () => `call${String(++n).padStart(4, '0')}abc`, () => clock);
  return { svc, store, setNow: (d: Date) => (clock = d) };
}

describe('call lifecycle', () => {
  it('rings, is accepted, issues tokens only to participants, then becomes active on both joins', async () => {
    const { svc } = makeService();
    const call = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'VIDEO' });
    expect(call.status).toBe('RINGING');
    await expect(svc.issueToken({ callId: call.id, userId: 'pat', displayName: 'P', ttlSeconds: 600 })).rejects.toThrow(CallError);
    await expect(svc.respond({ callId: call.id, userId: 'pat', accept: true })).rejects.toMatchObject({ code: 'NOT_CALLEE' });
    const accepted = await svc.respond({ callId: call.id, userId: 'doc', accept: true });
    expect(accepted.status).toBe('ACCEPTED');
    const t = await svc.issueToken({ callId: call.id, userId: 'doc', displayName: 'Dr', ttlSeconds: 600 });
    expect(t.room).toBe(call.roomName);
    await expect(svc.issueToken({ callId: call.id, userId: 'stranger', displayName: 'X', ttlSeconds: 600 })).rejects.toMatchObject({ code: 'NOT_PARTICIPANT' });
    await svc.applyWebhook({ event: 'participant_joined', id: 'e1', room: { name: call.roomName }, participant: { identity: 'u_pat' } });
    await svc.applyWebhook({ event: 'participant_joined', id: 'e2', room: { name: call.roomName }, participant: { identity: 'u_doc' } });
    const active = await svc.issueToken({ callId: call.id, userId: 'pat', displayName: 'P', ttlSeconds: 600 });
    expect(active.room).toBe(call.roomName);
  });

  it('is not startable outside an in-progress consultation and only one call is open at a time', async () => {
    const { svc } = makeService();
    await expect(svc.start({ consultation: { ...consultation, status: 'AWAITING_DOCTOR' }, initiatorUserId: 'pat', mode: 'AUDIO' })).rejects.toMatchObject({ code: 'CONSULTATION_NOT_ACTIVE' });
    await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    await expect(svc.start({ consultation, initiatorUserId: 'doc', mode: 'AUDIO' })).rejects.toMatchObject({ code: 'CALL_ALREADY_OPEN' });
  });

  it('one live call per doctor: a second patient on a different consultation gets DOCTOR_BUSY, '
    + 'but booking/chat on that other consultation is untouched', async () => {
    const { svc } = makeService();
    const first = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    const other = { id: 'cons-other', status: 'IN_PROGRESS', patientUserId: 'pat2', doctorUserId: 'doc' };
    await expect(svc.start({ consultation: other, initiatorUserId: 'pat2', mode: 'AUDIO' })).rejects.toMatchObject({ code: 'DOCTOR_BUSY' });
    // Once the doctor's first call ends, the same other consultation can start a call.
    await svc.cancel({ callId: first.id, userId: 'pat' });
    const second = await svc.start({ consultation: other, initiatorUserId: 'pat2', mode: 'AUDIO' });
    expect(second.status).toBe('RINGING');
  });

  it('caller can cancel a ringing call; rejection by callee ends it', async () => {
    const { svc } = makeService();
    const a = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    expect((await svc.cancel({ callId: a.id, userId: 'pat' })).status).toBe('CANCELLED');
    const b = await svc.start({ consultation, initiatorUserId: 'doc', mode: 'AUDIO' });
    expect((await svc.respond({ callId: b.id, userId: 'pat', accept: false })).status).toBe('REJECTED');
  });

  it('marks unanswered calls missed after the ring timeout', async () => {
    const { svc, setNow } = makeService(new Date('2026-12-12T06:00:00Z'));
    const c = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    expect(await svc.expireRinging({ callId: c.id, ringTimeoutSeconds: 45 })).toBeNull();
    setNow(new Date('2026-12-12T06:01:00Z'));
    expect((await svc.expireRinging({ callId: c.id, ringTimeoutSeconds: 45 }))?.status).toBe('MISSED');
  });

  it('computes duration from active to room_finished using server time only', async () => {
    const { svc, store, setNow } = makeService(new Date('2026-12-12T06:00:00Z'));
    const c = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'VIDEO' });
    await svc.respond({ callId: c.id, userId: 'doc', accept: true });
    await svc.applyWebhook({ event: 'participant_joined', id: 'j1', room: { name: c.roomName }, participant: { identity: 'u_pat' } });
    setNow(new Date('2026-12-12T06:00:10Z'));
    await svc.applyWebhook({ event: 'participant_joined', id: 'j2', room: { name: c.roomName }, participant: { identity: 'u_doc' } });
    setNow(new Date('2026-12-12T06:05:10Z'));
    await svc.applyWebhook({ event: 'room_finished', id: 'f1', room: { name: c.roomName } });
    // Hanging up on an already-ended call is safe: it returns the final state and changes nothing.
    await expect(svc.end({ callId: c.id, userId: 'pat' })).resolves.toMatchObject({ status: 'ENDED' });
    const done = (await store.get(c.id))!;
    expect(done.status).toBe('ENDED');
    expect(done.durationSeconds).toBe(300);
  });

  it('ignores duplicate webhook deliveries', async () => {
    const { svc } = makeService();
    const c = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    const ev = { event: 'participant_joined', id: 'same', room: { name: c.roomName }, participant: { identity: 'u_pat' } };
    expect(await svc.applyWebhook(ev)).toBe('APPLIED');
    expect(await svc.applyWebhook(ev)).toBe('DUPLICATE');
    expect(await svc.applyWebhook({ event: 'room_started', id: 'x', room: { name: 'tc_unknown12345' } })).toBe('UNKNOWN_ROOM');
  });
});

describe('LiveKit webhook verification', () => {
  const body = JSON.stringify({ event: 'room_finished', id: 'w1', room: { name: 'tc_abcdefgh12' } });
  const sign = (b: string, secret = cfg.apiSecret, iss = cfg.apiKey) =>
    new SignJWT({ sha256: createHash('sha256').update(b, 'utf8').digest('base64') })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(iss)
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(secret));

  it('accepts a correctly signed body', async () => {
    const ev = await verifyLiveKitWebhook({ rawBody: body, authorization: await sign(body), apiKey: cfg.apiKey, apiSecret: cfg.apiSecret });
    expect(ev.event).toBe('room_finished');
  });

  it('rejects a changed body, wrong secret, wrong issuer, and missing header', async () => {
    const tok = await sign(body);
    await expect(verifyLiveKitWebhook({ rawBody: body.replace('w1', 'w2'), authorization: tok, apiKey: cfg.apiKey, apiSecret: cfg.apiSecret })).rejects.toBeInstanceOf(WebhookVerificationError);
    await expect(verifyLiveKitWebhook({ rawBody: body, authorization: await sign(body, 'otherothersecretotherothersecret1'), apiKey: cfg.apiKey, apiSecret: cfg.apiSecret })).rejects.toBeInstanceOf(WebhookVerificationError);
    await expect(verifyLiveKitWebhook({ rawBody: body, authorization: await sign(body, cfg.apiSecret, 'evil'), apiKey: cfg.apiKey, apiSecret: cfg.apiSecret })).rejects.toBeInstanceOf(WebhookVerificationError);
    await expect(verifyLiveKitWebhook({ rawBody: body, authorization: undefined, apiKey: cfg.apiKey, apiSecret: cfg.apiSecret })).rejects.toBeInstanceOf(WebhookVerificationError);
  });
});

describe('ringing timeout sweep', () => {
  it('marks only calls past the ring timeout as MISSED', async () => {
    let clock = new Date('2026-12-12T06:00:00Z');
    let n = 0;
    const store = new InMemoryCallStore();
    const svc = new CallService(store, cfg, () => `sweep${String(++n).padStart(4, '0')}xyz`, () => clock);
    const old = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    clock = new Date('2026-12-12T06:00:30Z');
    // A different doctor here: this test is about the per-call ring-timeout sweep, not the
    // one-live-call-per-doctor rule (covered separately), so the two RINGING calls must not
    // collide on DOCTOR_BUSY.
    const fresh = await svc.start({ consultation: { ...consultation, id: 'cons2', doctorUserId: 'doc2' }, initiatorUserId: 'pat', mode: 'AUDIO' });
    clock = new Date('2026-12-12T06:00:50Z');
    expect(await svc.sweepRinging(45)).toBe(1);
    expect((await store.get(old.id))!.status).toBe('MISSED');
    expect((await store.get(fresh.id))!.status).toBe('RINGING');
  });
});

describe('hang up, stale calls and call records', () => {
  it('keeps a three minute call active when heartbeats and sweeps reach different instances', async () => {
    const start = Date.parse('2026-12-12T06:00:00Z');
    let clock = start;
    const store = new InMemoryCallStore();
    const api = new CallService(store, cfg, () => 'TEST-call-12345678', () => new Date(clock));
    const sweeper = new CallService(store, cfg, () => 'TEST-unused-12345678', () => new Date(clock));
    const call = await api.start({
      consultation: { id: 'TEST-consult', status: 'IN_PROGRESS', patientUserId: 'TEST-patient', doctorUserId: 'TEST-doctor' },
      initiatorUserId: 'TEST-patient', mode: 'VIDEO',
    });
    await api.respond({ callId: call.id, userId: 'TEST-doctor', accept: true });
    await api.markJoined({ callId: call.id, userId: 'TEST-patient' });
    await api.markJoined({ callId: call.id, userId: 'TEST-doctor' });
    for (let seconds = 15; seconds <= 180; seconds += 15) {
      clock = start + seconds * 1000;
      await api.get({ callId: call.id, userId: 'TEST-patient' });
      await api.get({ callId: call.id, userId: 'TEST-doctor' });
      expect(await sweeper.sweepStale(40)).toBe(0);
    }
    expect((await store.get(call.id))?.status).toBe('ACTIVE');
    clock = start + 221_000;
    expect(await sweeper.sweepStale(40)).toBe(1);
    expect((await store.get(call.id))?.events.at(-1)?.type).toBe('STALE_HEARTBEAT');
  });

  it('does not sweep a call that receives a heartbeat during the update', async () => {
    let clock = Date.parse('2026-12-12T06:00:00Z');
    class RacingStore extends InMemoryCallStore {
      override async update(...args: Parameters<InMemoryCallStore['update']>) {
        if (args[2]) await this.touchHeartbeat(args[0].id, new Date(clock));
        return super.update(...args);
      }
    }
    const store = new RacingStore();
    const svc = new CallService(store, cfg, () => 'TEST-race-12345678', () => new Date(clock));
    const call = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    await svc.respond({ callId: call.id, userId: 'doc', accept: true });
    await svc.markJoined({ callId: call.id, userId: 'pat' });
    await svc.markJoined({ callId: call.id, userId: 'doc' });
    clock += 45_000;
    expect(await svc.sweepStale(40)).toBe(0);
    expect((await store.get(call.id))?.status).toBe('ACTIVE');
  });
  function withHook(start = new Date('2026-12-12T06:00:00Z')) {
    let clock = start;
    let n = 0;
    const finished: { id: string; status: string; durationSeconds: number | null }[] = [];
    const store = new InMemoryCallStore();
    const svc = new CallService(store, cfg, () => `call${String(++n).padStart(4, '0')}abc`, () => clock, async (c) => {
      finished.push({ id: c.id, status: c.status, durationSeconds: c.durationSeconds });
    });
    return { svc, finished, setNow: (d: Date) => (clock = d) };
  }

  it('hanging up is allowed in every state and is safe to repeat', async () => {
    const { svc, finished } = withHook();
    const a = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    // The caller cancels after the callee already answered: this is a normal hang-up, not an error.
    await svc.respond({ callId: a.id, userId: 'doc', accept: true });
    expect((await svc.cancel({ callId: a.id, userId: 'pat' })).status).toBe('ENDED');
    expect((await svc.end({ callId: a.id, userId: 'doc' })).status).toBe('ENDED'); // again: no error
    expect((await svc.cancel({ callId: a.id, userId: 'pat' })).status).toBe('ENDED');
    expect(finished.filter((f) => f.id === a.id)).toHaveLength(1); // the chat record is written once

    // Ending a call that is still ringing: the caller cancels it, the callee declines it.
    const b = await svc.start({ consultation, initiatorUserId: 'doc', mode: 'VIDEO' });
    expect((await svc.end({ callId: b.id, userId: 'doc' })).status).toBe('CANCELLED');
    const c = await svc.start({ consultation, initiatorUserId: 'doc', mode: 'VIDEO' });
    expect((await svc.end({ callId: c.id, userId: 'pat' })).status).toBe('REJECTED');
    expect(finished.map((f) => f.status)).toEqual(['ENDED', 'CANCELLED', 'REJECTED']);
  });

  it('starts timing when both apps report they joined, and records the duration', async () => {
    const { svc, finished, setNow } = withHook();
    const a = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'VIDEO' });
    await svc.respond({ callId: a.id, userId: 'doc', accept: true });
    expect((await svc.markJoined({ callId: a.id, userId: 'pat' })).status).toBe('ACCEPTED');
    setNow(new Date('2026-12-12T06:00:05Z'));
    const active = await svc.markJoined({ callId: a.id, userId: 'doc' });
    expect(active.status).toBe('ACTIVE');
    setNow(new Date('2026-12-12T06:01:05Z'));
    const ended = await svc.end({ callId: a.id, userId: 'pat' });
    expect(ended.durationSeconds).toBe(60);
    expect(finished[0]).toMatchObject({ id: a.id, status: 'ENDED', durationSeconds: 60 });
    await expect(svc.markJoined({ callId: a.id, userId: 'stranger' })).rejects.toMatchObject({ code: 'NOT_PARTICIPANT' });
  });

  it('records rejected, missed and cancelled calls too', async () => {
    const { svc, finished, setNow } = withHook();
    const a = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    setNow(new Date('2026-12-12T06:02:00Z'));
    await svc.expireRinging({ callId: a.id, ringTimeoutSeconds: 45 });
    expect(finished.map((f) => f.status)).toEqual(['MISSED']);
  });

  it('closes answered calls that nobody has looked at, so they cannot block new calls', async () => {
    const { svc, finished, setNow } = withHook(new Date('2026-12-12T06:00:00Z'));
    const a = await svc.start({ consultation, initiatorUserId: 'pat', mode: 'AUDIO' });
    await svc.respond({ callId: a.id, userId: 'doc', accept: true });
    setNow(new Date('2026-12-12T06:00:20Z'));
    expect(await svc.sweepStale(40)).toBe(0); // still fresh
    await svc.get({ callId: a.id, userId: 'pat' }); // an app is polling
    setNow(new Date('2026-12-12T06:00:55Z'));
    expect(await svc.sweepStale(40)).toBe(0); // seen 35 s ago
    setNow(new Date('2026-12-12T06:01:30Z'));
    expect(await svc.sweepStale(40)).toBe(1);
    expect(finished[0]).toMatchObject({ id: a.id, status: 'FAILED' }); // never became active
    // A new call can start now.
    await expect(svc.start({ consultation, initiatorUserId: 'doc', mode: 'AUDIO' })).resolves.toBeTruthy();
  });
});
