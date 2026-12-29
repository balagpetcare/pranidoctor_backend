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
  let online = true;
  const wallet = new FakeWallet();
  const store = new InMemoryInstantStore();
  const animals = new Map<string, { ownerUserId: string; label: string; speciesCode: string }>([
    ['a-mine', { ownerUserId: 'patient1', label: 'বুলু (গরু)', speciesCode: 'COW' }],
    ['a-other', { ownerUserId: 'someone-else', label: 'অন্য (ছাগল)', speciesCode: 'GOAT' }],
  ]);
  const species = new Map<string, string>([['COW', 'গরু'], ['GOAT', 'ছাগল']]);
  const svc = new InstantConsultationService({
    store,
    gateway,
    wallet,
    doctors: {
      getInstantOffer: async (id) => (id === 'doc1' ? { available: online, feePoisha: FEE } : id === 'docOff' ? { available: false, feePoisha: FEE } : null),
    },
    animals: { getSummary: async (id) => animals.get(id) ?? null, getSpeciesLabel: async (code) => species.get(code) ?? null },
    responseWindowSeconds: async () => 600,
    now: () => now,
    newMerchantTransactionId: () => `m${++n}`,
  });
  return { svc, store, wallet, goOffline: () => { online = false; },
    advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
}

const req = { patientUserId: 'patient1', doctorUserId: 'doc1', problem: 'গরুর জ্বর', animalId: null as string | null, animalSpeciesCode: 'COW' as string | null };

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
    expect(paid.respondBy?.toISOString()).toBe('2026-12-12T10:10:00.000Z');
    expect(await svc.awaitingForDoctor('doc1')).toHaveLength(1);
  });

  it('refunds a payment if the doctor went offline before confirmation', async () => {
    const { svc, wallet, goOffline } = setup();
    await svc.request(req);
    goOffline();
    expect((await svc.applyPayment('m1')).status).toBe('REFUNDED');
    expect(await svc.awaitingForDoctor('doc1')).toHaveLength(0);
    expect(wallet.credits.size).toBe(1);
  });

  it('prevents acceptance after the doctor goes offline', async () => {
    const { svc, goOffline } = setup();
    await svc.request(req);
    await svc.applyPayment('m1');
    goOffline();
    await expect(svc.accept({ consultationId: 'c1', doctorUserId: 'doc1' }))
      .rejects.toMatchObject({ code: 'DOCTOR_UNAVAILABLE' });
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

  it('activates a wallet-paid request without opening a gateway', async () => {
    const { svc, store } = setup();
    const result = await svc.request({ ...req, problem: '', animalSpeciesCode: 'GOAT', offeringId: 'offer1', payWith: 'WALLET' });
    expect(result).toMatchObject({ status: 'AWAITING_DOCTOR', redirectUrl: null });
    expect(await store.get(result.consultationId)).toMatchObject({ intakeSpeciesCode: 'GOAT', intakeOfferingId: 'offer1' });
    expect(await svc.awaitingForDoctor('doc1')).toHaveLength(1);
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

  it('rejects a capture for another merchant transaction', async () => {
    const gateway: PaymentGatewayAdapter = {
      provider: 'TEST', capabilities: { refundApi: false, webhook: false },
      initialize: async () => ({ redirectUrl: 'https://x.invalid/pay' }),
      verify: async () => ({ merchantTransactionId: 'other', status: 'CAPTURED', amountPoisha: FEE, currency: 'BDT' }),
    };
    const { svc, store } = setup(gateway);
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

  it('requires an animal type or a registered animal', async () => {
    const { svc } = setup();
    await expect(svc.request({ ...req, animalSpeciesCode: null })).rejects.toMatchObject({ code: 'ANIMAL_TYPE_INVALID' });
  });

  it('offer() reports availability, fee and the response limit', async () => {
    const { svc } = setup();
    expect(await svc.offer('doc1')).toEqual({ available: true, feePoisha: FEE, responseWindowSeconds: 600 });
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

  it('allows an empty problem and rejects unavailable doctors', async () => {
    const { svc } = setup();
    await expect(svc.request({ ...req, problem: '  ' })).resolves.toMatchObject({ status: 'PENDING_PAYMENT' });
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

  it('accepting after the deadline fails with current status details', async () => {
    const { svc, advance } = await paid();
    advance(10 * 60_000);
    await expect(svc.accept({ consultationId: 'c1', doctorUserId: 'doc1' }))
      .rejects.toMatchObject({
        code: 'NOT_AWAITING_DOCTOR',
        details: { currentStatus: 'EXPIRED' },
      });
  });

  it('returns current status details when a doctor loses a response race', async () => {
    const { svc, store } = await paid();
    await svc.accept({ consultationId: 'c1', doctorUserId: 'doc1' });
    await expect(svc.decline({ consultationId: 'c1', doctorUserId: 'doc1' }))
      .rejects.toMatchObject({
        code: 'NOT_AWAITING_DOCTOR',
        details: { currentStatus: 'IN_PROGRESS' },
      });
    expect((await store.get('c1'))?.status).toBe('IN_PROGRESS');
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
    advance(9 * 60_000);
    expect(await svc.sweepExpired()).toBe(0);
  });

  it('retries a failed wallet refund on the next sweep', async () => {
    const { svc, store, wallet, advance } = await paid();
    const credit = wallet.credit.bind(wallet);
    let unavailable = true;
    wallet.credit = async args => {
      if (unavailable) throw new Error('wallet unavailable');
      return credit(args);
    };
    advance(15 * 60_000);
    expect(await svc.sweepExpired()).toBe(1);
    expect((await store.get('c1'))?.status).toBe('EXPIRED');
    unavailable = false;
    expect(await svc.sweepExpired()).toBe(0);
    expect((await store.get('c1'))?.status).toBe('REFUNDED');
    expect(wallet.credits.size).toBe(1);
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
