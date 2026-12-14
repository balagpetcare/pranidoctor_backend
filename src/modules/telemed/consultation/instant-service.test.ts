import { describe, expect, it } from 'vitest';

import { FakeGatewayAdapter, type PaymentGatewayAdapter, type VerifyResult } from '../payments/gateway.js';
import { InMemoryInstantStore } from './instant-memory-store.js';
import { InstantConsultationService, InstantError, type WalletPort } from './instant-service.js';

const FEE = 55000n; // 550.00 BDT in poisha
const T0 = new Date('2026-12-12T10:00:00Z');

class FakeWallet implements WalletPort {
  readonly credits = new Map<string, { userId: string; amountPoisha: bigint }>();
  async credit(a: { userId: string; amountPoisha: bigint; idempotencyKey: string }): Promise<{ duplicate: boolean }> {
    const dup = this.credits.has(a.idempotencyKey);
    if (!dup) this.credits.set(a.idempotencyKey, { userId: a.userId, amountPoisha: a.amountPoisha });
    return { duplicate: dup };
  }
}

function setup(gateway: PaymentGatewayAdapter = new FakeGatewayAdapter('CAPTURED')) {
  let now = T0;
  let n = 0;
  const wallet = new FakeWallet();
  const store = new InMemoryInstantStore();
  const animals = new Map<string, { ownerUserId: string; label: string }>([
    ['a-mine', { ownerUserId: 'patient1', label: 'বুলু (গরু)' }],
    ['a-other', { ownerUserId: 'someone-else', label: 'অন্য (ছাগল)' }],
  ]);
  const species = new Map<string, string>([['COW', 'গরু'], ['GOAT', 'ছাগল']]);
  const svc = new InstantConsultationService({
    store,
    gateway,
    wallet,
    doctors: {
      getInstantOffer: async (id) => (id === 'doc1' ? { available: true, feePoisha: FEE } : id === 'docOff' ? { available: false, feePoisha: FEE } : null),
    },
    animals: { getSummary: async (id) => animals.get(id) ?? null, getSpeciesLabel: async (code) => species.get(code) ?? null },
    responseWindowSeconds: async () => 900,
    now: () => now,
    newMerchantTransactionId: () => `m${++n}`,
  });
  return { svc, store, wallet, advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
}

const req = { patientUserId: 'patient1', doctorUserId: 'doc1', problem: 'গরুর জ্বর', animalId: null as string | null, animalSpeciesCode: null as string | null };

describe('instant consultation: request and payment', () => {
  it('creates a pending request and does not notify the doctor before payment', async () => {
    const { svc } = setup();
    const r = await svc.request(req);
    expect(r.redirectUrl).toContain('m1');
    expect(r.feePoisha).toBe(FEE);
    expect(await svc.awaitingForDoctor('doc1')).toHaveLength(0);
  });

  it('after a verified payment the doctor sees it with a deadline of the response window', async () => {
    const { svc } = setup();
    await svc.request(req);
    const paid = await svc.applyPayment('m1');
    expect(paid.status).toBe('AWAITING_DOCTOR');
    expect(paid.respondBy?.toISOString()).toBe('2026-12-12T10:15:00.000Z');
    expect(await svc.awaitingForDoctor('doc1')).toHaveLength(1);
  });

  it('applying the same payment twice changes nothing', async () => {
    const { svc, advance } = setup();
    await svc.request(req);
    const first = await svc.applyPayment('m1');
    advance(60_000);
    const second = await svc.applyPayment('m1');
    expect(second.respondBy?.getTime()).toBe(first.respondBy?.getTime());
  });

  it('a failed payment never reaches the doctor', async () => {
    const { svc } = setup(new FakeGatewayAdapter('FAILED'));
    await svc.request(req);
    const r = await svc.applyPayment('m1');
    expect(r.status).toBe('PAYMENT_FAILED');
    expect(await svc.awaitingForDoctor('doc1')).toHaveLength(0);
  });

  it('a pending payment stays pending', async () => {
    const { svc } = setup(new FakeGatewayAdapter('PENDING'));
    await svc.request(req);
    expect((await svc.applyPayment('m1')).status).toBe('PENDING_PAYMENT');
  });

  it('rejects a captured payment whose amount differs from the fee', async () => {
    const wrong: PaymentGatewayAdapter = {
      provider: 'TEST',
      capabilities: { refundApi: false, webhook: false },
      initialize: async () => ({ redirectUrl: 'https://x.invalid/pay' }),
      verify: async (id): Promise<VerifyResult> => ({ merchantTransactionId: id, status: 'CAPTURED', amountPoisha: 100n, currency: 'BDT' }),
    };
    const { svc, store } = setup(wrong);
    await svc.request(req);
    await expect(svc.applyPayment('m1')).rejects.toMatchObject({ code: 'PAYMENT_AMOUNT_MISMATCH' });
    expect((await store.get('c1'))?.status).toBe('PENDING_PAYMENT');
  });
});

describe('instant consultation: intake rules', () => {
  it('accepts a request with the customer\'s own animal', async () => {
    const { svc, store } = setup();
    await svc.request({ ...req, animalId: 'a-mine' });
    const c = await store.get('c1');
    expect(c?.intakeAnimalId).toBe('a-mine');
    expect(c?.intakeAnimalType).toBe('বুলু (গরু)');
  });

  it('stores the species label when no registered animal is chosen', async () => {
    const { svc, store } = setup();
    await svc.request({ ...req, animalSpeciesCode: 'GOAT' });
    const c = await store.get('c1');
    expect(c?.intakeAnimalId).toBeNull();
    expect(c?.intakeAnimalType).toBe('ছাগল');
  });

  it('rejects an unknown species code', async () => {
    const { svc } = setup();
    await expect(svc.request({ ...req, animalSpeciesCode: 'DRAGON' })).rejects.toMatchObject({ code: 'ANIMAL_TYPE_INVALID' });
  });

  it('works with no animal information at all', async () => {
    const { svc, store } = setup();
    await svc.request(req);
    expect((await store.get('c1'))?.intakeAnimalType).toBeNull();
  });

  it('offer() reports availability, fee and the response limit', async () => {
    const { svc } = setup();
    expect(await svc.offer('doc1')).toEqual({ available: true, feePoisha: FEE, responseWindowSeconds: 900 });
    expect(await svc.offer('docOff')).toMatchObject({ available: false });
    expect(await svc.offer('nobody')).toBeNull();
  });

  it('rejects an animal that belongs to someone else', async () => {
    const { svc } = setup();
    await expect(svc.request({ ...req, animalId: 'a-other' })).rejects.toMatchObject({ code: 'ANIMAL_NOT_OWNED' });
  });

  it('a doctor cannot book himself', async () => {
    const { svc } = setup();
    await expect(svc.request({ ...req, patientUserId: 'doc1' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('rejects an empty problem and an unavailable doctor', async () => {
    const { svc } = setup();
    await expect(svc.request({ ...req, problem: '  ' })).rejects.toMatchObject({ code: 'PROBLEM_REQUIRED' });
    await expect(svc.request({ ...req, doctorUserId: 'docOff' })).rejects.toBeInstanceOf(InstantError);
    await expect(svc.request({ ...req, doctorUserId: 'nobody' })).rejects.toMatchObject({ code: 'DOCTOR_UNAVAILABLE' });
  });
});

describe('instant consultation: doctor response and expiry', () => {
  async function paid() {
    const ctx = setup();
    await ctx.svc.request(req);
    await ctx.svc.applyPayment('m1');
    return ctx;
  }

  it('the assigned doctor can accept inside the window', async () => {
    const { svc, advance } = await paid();
    advance(5 * 60_000);
    expect((await svc.accept({ consultationId: 'c1', doctorUserId: 'doc1' })).status).toBe('IN_PROGRESS');
  });

  it('another doctor cannot accept', async () => {
    const { svc } = await paid();
    await expect(svc.accept({ consultationId: 'c1', doctorUserId: 'doc2' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('accepting after the deadline fails', async () => {
    const { svc, advance } = await paid();
    advance(15 * 60_000);
    await expect(svc.accept({ consultationId: 'c1', doctorUserId: 'doc1' })).rejects.toMatchObject({ code: 'NOT_AWAITING_DOCTOR' });
  });

  it('an unanswered request expires and the full fee goes to the wallet exactly once', async () => {
    const { svc, store, wallet, advance } = await paid();
    advance(15 * 60_000);
    expect(await svc.sweepExpired()).toBe(1);
    expect((await store.get('c1'))?.status).toBe('REFUNDED');
    expect([...wallet.credits.values()]).toEqual([{ userId: 'patient1', amountPoisha: FEE }]);
    expect(await svc.sweepExpired()).toBe(0);
    expect(wallet.credits.size).toBe(1);
  });

  it('does not expire a request that is still inside the window', async () => {
    const { svc, advance } = await paid();
    advance(14 * 60_000);
    expect(await svc.sweepExpired()).toBe(0);
  });

  it('a declined request is refunded to the wallet', async () => {
    const { svc, store, wallet } = await paid();
    await svc.decline({ consultationId: 'c1', doctorUserId: 'doc1' });
    expect((await store.get('c1'))?.status).toBe('REFUNDED');
    expect(wallet.credits.size).toBe(1);
  });

  it('refund recovery: a repeated refund call never double-credits', async () => {
    const { svc, store, wallet, advance } = await paid();
    advance(15 * 60_000);
    await svc.sweepExpired();
    const c = await store.get('c1');
    if (!c) throw new Error('missing');
    await svc.refundToWallet(c, 'retry');
    expect(wallet.credits.size).toBe(1);
  });
});
