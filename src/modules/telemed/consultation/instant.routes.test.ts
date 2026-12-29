import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { devAuthUserId } from '../calls/calls.routes.js';
import { FakeGatewayAdapter } from '../payments/gateway.js';
import { InMemoryInstantStore } from './instant-memory-store.js';
import { InstantConsultationService, type WalletPort } from './instant-service.js';
import { createInstantRouter } from './instant.routes.js';

let base = '';
let server: import('node:http').Server;

const wallet: WalletPort = { credit: async () => ({ duplicate: false }) };

beforeAll(async () => {
  let n = 0;
  const service = new InstantConsultationService({
    store: new InMemoryInstantStore(),
    gateway: new FakeGatewayAdapter('CAPTURED'),
    wallet,
    doctors: { getInstantOffer: async (id) => (id === 'doc1' ? { available: true, feePoisha: 55000n } : null) },
    animals: {
      getSummary: async (id) => (id === 'a-mine' ? { ownerUserId: 'pat', label: 'বুলু (গরু)', speciesCode: 'COW' } : id === 'a-other' ? { ownerUserId: 'someone', label: 'অন্য', speciesCode: 'COW' } : null),
      getSpeciesLabel: async (code) => (code === 'COW' ? 'গরু' : null),
    },
    responseWindowSeconds: async () => 900,
    now: () => new Date(),
    newMerchantTransactionId: () => `m${++n}`,
  });
  const app = express();
  app.use(
    '/api/telemed',
    createInstantRouter({ service, authUserId: devAuthUserId, resolveDoctorUserId: async (p) => (p === 'prof-doc1' ? 'doc1' : null) }),
  );
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/telemed`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

const call = (path: string, method: string, user: string | null, body?: unknown) =>
  fetch(`${base}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(user ? { 'x-dev-user-id': user } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('instant consultation HTTP API', () => {
  it('rejects unauthenticated requests', async () => {
    expect((await call('/instant/requests', 'POST', null, { doctorUserId: 'doc1', problem: 'x' })).status).toBe(401);
  });

  it('rejects a malformed body', async () => {
    expect((await call('/instant/requests', 'POST', 'pat', { problem: 'x' })).status).toBe(400);
  });

  it('refuses an animal that is not the customer\'s', async () => {
    const r = await call('/instant/requests', 'POST', 'pat', { doctorUserId: 'doc1', problem: 'জ্বর', animalId: 'a-other' });
    expect(r.status).toBe(422);
    expect((await r.json()).error).toBe('ANIMAL_NOT_OWNED');
  });

  it('refuses a doctor who is not available', async () => {
    expect((await call('/instant/requests', 'POST', 'pat', { doctorUserId: 'nobody', problem: 'জ্বর', animalSpeciesCode: 'COW' })).status).toBe(409);
  });

  it('full path: request, payment return, doctor sees it, accepts; outsiders cannot', async () => {
    const created = await call('/instant/requests', 'POST', 'pat', { doctorUserId: 'doc1', problem: 'গরুর জ্বর', animalId: 'a-mine' });
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body.feeBdt).toBe('550.00');
    const id = body.consultationId as string;

    // Before payment the doctor sees nothing.
    expect((await (await call('/instant/incoming', 'GET', 'doc1')).json()).consultations).toHaveLength(0);

    // The browser return only triggers verification.
    const ret = await fetch(`${base}/payments/return?merchantTransactionId=m1`);
    expect(ret.status).toBe(200);
    expect((await ret.json()).status).toBe('AWAITING_DOCTOR');

    const incoming = (await (await call('/instant/incoming', 'GET', 'doc1')).json()).consultations;
    expect(incoming).toHaveLength(1);
    expect(incoming[0].id).toBe(id);

    expect((await call(`/instant/consultations/${id}`, 'GET', 'stranger')).status).toBe(404);
    expect((await call(`/instant/consultations/${id}/accept`, 'POST', 'doc2')).status).toBe(403);

    const accepted = await call(`/instant/consultations/${id}/accept`, 'POST', 'doc1');
    expect(accepted.status).toBe(200);
    expect((await accepted.json()).status).toBe('IN_PROGRESS');
    const repeated = await call(`/instant/consultations/${id}/accept`, 'POST', 'doc1');
    expect(repeated.status).toBe(409);
    expect(await repeated.json()).toMatchObject({
      error: 'NOT_AWAITING_DOCTOR',
      message: 'NOT_AWAITING_DOCTOR',
      details: { currentStatus: 'IN_PROGRESS' },
    });
    expect((await call(`/instant/consultations/${id}`, 'GET', 'pat')).status).toBe(200);
  });

  it('offer endpoint reports fee, availability and the wait limit (by profile id)', async () => {
    const r = await call('/instant/offer?doctorProfileId=prof-doc1', 'GET', 'pat');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ available: true, feeBdt: '550.00', responseWindowMinutes: 15 });
    const none = await (await call('/instant/offer?doctorUserId=nobody', 'GET', 'pat')).json();
    expect(none.available).toBe(false);
    expect((await call('/instant/offer', 'GET', 'pat')).status).toBe(400);
  });

  it('accepts a doctor profile id and a species code instead of a registered animal', async () => {
    const r = await call('/instant/requests', 'POST', 'pat', { doctorProfileId: 'prof-doc1', problem: 'খাচ্ছে না', animalSpeciesCode: 'COW' });
    expect(r.status).toBe(201);
    const bad = await call('/instant/requests', 'POST', 'pat', { doctorProfileId: 'prof-doc1', problem: 'x', animalSpeciesCode: 'NOPE' });
    expect(bad.status).toBe(422);
  });

  it('customer can trigger a server-side payment check; others cannot', async () => {
    const created = await (await call('/instant/requests', 'POST', 'pat', { doctorUserId: 'doc1', problem: 'ঠিক নেই', animalSpeciesCode: 'COW' })).json();
    const id = created.consultationId as string;
    expect((await call(`/instant/consultations/${id}/verify-payment`, 'POST', 'stranger')).status).toBe(404);
    const ok = await call(`/instant/consultations/${id}/verify-payment`, 'POST', 'pat');
    expect(ok.status).toBe(200);
    expect((await ok.json()).status).toBe('AWAITING_DOCTOR');
  });

  it('payment return without an id is rejected', async () => {
    expect((await fetch(`${base}/payments/return`)).status).toBe(400);
  });

  it('lists only the signed-in customer\'s own instant consultations', async () => {
    const created = await (await call('/instant/requests', 'POST', 'mine-pat', { doctorUserId: 'doc1', problem: 'খাচ্ছে না', animalSpeciesCode: 'COW' })).json();
    const mine = (await (await call('/instant/mine', 'GET', 'mine-pat')).json()).consultations as { id: string; createdAt: string | null }[];
    expect(mine.map((c) => c.id)).toContain(created.consultationId);
    expect(mine[0]?.createdAt).not.toBeNull();
    expect((await (await call('/instant/mine', 'GET', 'other-pat')).json()).consultations).toHaveLength(0);
    expect((await call('/instant/mine', 'GET', null)).status).toBe(401);
  });

  it('lets the doctor list paid consultations addressed to them, never unpaid ones', async () => {
    const paid = await (await call('/instant/requests', 'POST', 'doc-list-pat', { doctorUserId: 'doc1', problem: 'জ্বর', animalSpeciesCode: 'COW' })).json();
    expect((await call(`/instant/consultations/${paid.consultationId}/verify-payment`, 'POST', 'doc-list-pat')).status).toBe(200);
    const list = (await (await call('/instant/mine?role=doctor', 'GET', 'doc1')).json()).consultations as { id: string }[];
    expect(list.map((c) => c.id)).toContain(paid.consultationId);
    expect((await (await call('/instant/mine?role=doctor', 'GET', 'doc-list-pat')).json()).consultations).toHaveLength(0);
  });
});
