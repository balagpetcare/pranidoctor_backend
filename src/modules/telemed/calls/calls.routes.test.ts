import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CallService, InMemoryCallStore } from './call-service.js';
import { createCallRouter, devAuthUserId, InMemoryConsultationLookup } from './calls.routes.js';

const livekit = { url: 'ws://127.0.0.1:7880', apiKey: 'devkey', apiSecret: 'test-secret-test-secret-test-secret-1234' };
let base = '';
let server: import('node:http').Server;
const consultations = new InMemoryConsultationLookup();

beforeAll(async () => {
  let n = 0;
  const svc = new CallService(new InMemoryCallStore(), livekit, () => `c${String(++n).padStart(6, '0')}xyz`);
  const app = express();
  app.use('/api/telemed', createCallRouter({
    callService: svc,
    consultations,
    authUserId: devAuthUserId,
    livekit,
    tokenTtlSeconds: 600,
    displayName: (u) => `User ${u}`,
    devRoutes: true,
  }));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/telemed`;
  await fetch(`${base}/dev/consultations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'cons1', patientUserId: 'pat', doctorUserId: 'doc', status: 'IN_PROGRESS' }),
  });
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

const call = (path: string, method: string, user: string | null, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(user ? { 'x-dev-user-id': user } : {}), ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });

async function signedWebhook(event: object) {
  const body = JSON.stringify(event);
  const sha = createHash('sha256').update(body, 'utf8').digest('base64');
  const token = await new SignJWT({ sha256: sha })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(livekit.apiKey)
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(livekit.apiSecret));
  return { body, token };
}

describe('telemed call HTTP API', () => {
  it('rejects unauthenticated requests', async () => {
    const r = await call('/consultations/cons1/calls', 'POST', null, { mode: 'AUDIO' });
    expect(r.status).toBe(401);
  });

  it('full flow: start -> accept -> token -> join both -> end with duration', async () => {
    const start = await call('/consultations/cons1/calls', 'POST', 'pat', { mode: 'VIDEO' });
    expect(start.status).toBe(201);
    const c = await start.json();
    expect(c.status).toBe('RINGING');
    expect(c.roomName).toMatch(/^tc_/);

    expect((await call(`/calls/${c.id}/respond`, 'POST', 'pat', { accept: true })).status).toBe(403);
    const acc = await call(`/calls/${c.id}/respond`, 'POST', 'doc', { accept: true });
    expect((await acc.json()).status).toBe('ACCEPTED');

    const tok = await call(`/calls/${c.id}/token`, 'POST', 'doc');
    expect(tok.status).toBe(200);
    expect(tok.headers.get('cache-control')).toBe('no-store');
    const t = await tok.json();
    expect(t.url).toBe(livekit.url);
    expect(t.room).toBe(c.roomName);
    expect(typeof t.token).toBe('string');

    expect((await call(`/calls/${c.id}/token`, 'POST', 'stranger')).status).toBe(403);

    const join = async (id: string, identity: string) => {
      const { body, token } = await signedWebhook({ event: 'participant_joined', id, room: { name: c.roomName }, participant: { identity } });
      return fetch(`${base}/livekit/webhook`, { method: 'POST', headers: { authorization: token, 'content-type': 'application/webhook+json' }, body });
    };
    expect((await (await join('wh1', 'u_pat')).json()).result).toBe('APPLIED');
    expect((await (await join('wh2', 'u_doc')).json()).result).toBe('APPLIED');
    const active = await call(`/calls/${c.id}`, 'GET', 'pat');
    expect((await active.json()).status).toBe('ACTIVE');

    const { body: endBody, token: endTok } = await signedWebhook({ event: 'room_finished', id: 'wh3', room: { name: c.roomName } });
    const fin = await fetch(`${base}/livekit/webhook`, { method: 'POST', headers: { authorization: endTok }, body: endBody });
    expect((await fin.json()).result).toBe('APPLIED');
    const done = await (await call(`/calls/${c.id}`, 'GET', 'doc')).json();
    expect(done.status).toBe('ENDED');
    expect(typeof done.durationSeconds).toBe('number');
    expect(done).not.toHaveProperty('events');
  });

  it('lists ringing calls for the callee only, not for the caller', async () => {
    const c = await (await call('/consultations/cons1/calls', 'POST', 'pat', { mode: 'AUDIO' })).json();
    const forDoc = await (await call('/calls/incoming', 'GET', 'doc')).json();
    expect(forDoc.calls.map((x: { id: string }) => x.id)).toContain(c.id);
    const forPat = await (await call('/calls/incoming', 'GET', 'pat')).json();
    expect(forPat.calls.map((x: { id: string }) => x.id)).not.toContain(c.id);
    await call(`/calls/${c.id}/cancel`, 'POST', 'pat');
  });

  it('rejects webhooks without a valid signature', async () => {
    const r = await fetch(`${base}/livekit/webhook`, { method: 'POST', headers: { authorization: 'bad.token.here' }, body: '{"event":"room_finished"}' });
    expect(r.status).toBe(401);
  });

  it('validates mode and callee body, and refuses an unknown consultation', async () => {
    expect((await call('/consultations/cons1/calls', 'POST', 'pat', { mode: 'CHAT' })).status).toBe(400);
    expect((await call('/consultations/none/calls', 'POST', 'pat', { mode: 'AUDIO' })).status).toBe(404);
    const c = await (await call('/consultations/cons1/calls', 'POST', 'pat', { mode: 'AUDIO' })).json();
    expect((await call(`/calls/${c.id}/respond`, 'POST', 'doc', { accept: 'yes' })).status).toBe(400);
  });

  it('dev consultation seeding is not reachable without routes enabled (checked via env helper)', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    expect(devAuthUserId({ headers: { 'x-dev-user-id': 'x' } } as never)).toBeNull();
    process.env.NODE_ENV = prev;
  });
});
