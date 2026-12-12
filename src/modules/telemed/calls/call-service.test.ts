import { createHash } from 'node:crypto';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';

import { CallError, CallService, InMemoryCallStore } from './call-service.js';
import { InvalidCallTransitionError } from './call-state.js';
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
    // Ending an already-ended call must be refused by the state machine.
    await expect(svc.end({ callId: c.id, userId: 'pat' })).rejects.toThrow(InvalidCallTransitionError);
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
    const fresh = await svc.start({ consultation: { ...consultation, id: 'cons2' }, initiatorUserId: 'pat', mode: 'AUDIO' });
    clock = new Date('2026-12-12T06:00:50Z');
    expect(await svc.sweepRinging(45)).toBe(1);
    expect((await store.get(old.id))!.status).toBe('MISSED');
    expect((await store.get(fresh.id))!.status).toBe('RINGING');
  });
});
