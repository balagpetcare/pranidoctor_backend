import { describe, expect, it } from 'vitest';

import { EpsGatewayAdapter, FakeGatewayAdapter, GatewayNotConfiguredError } from './gateway.js';

describe('FakeGatewayAdapter', () => {
  it('captures and verifies server-side', async () => {
    const g = new FakeGatewayAdapter();
    await g.initialize({ merchantTransactionId: 'mtx1', amountPoisha: 50000n, currency: 'BDT', customerId: 'u1', description: 'x' });
    const v = await g.verify('mtx1');
    expect(v.status).toBe('CAPTURED');
    expect(v.amountPoisha).toBe(50000n);
  });

  it('treats unknown transactions as failed', async () => {
    expect((await new FakeGatewayAdapter().verify('nope')).status).toBe('FAILED');
  });

  it('makes refunds and payouts idempotent per key', async () => {
    const g = new FakeGatewayAdapter();
    const a = await g.refund!({ merchantTransactionId: 'm', amountPoisha: 1n, idempotencyKey: 'k' });
    const b = await g.refund!({ merchantTransactionId: 'm', amountPoisha: 1n, idempotencyKey: 'k' });
    expect(a).toEqual(b);
    const p1 = await g.disburse!({ payeeReference: 'd1', amountPoisha: 9n, idempotencyKey: 'pk' });
    const p2 = await g.disburse!({ payeeReference: 'd1', amountPoisha: 9n, idempotencyKey: 'pk' });
    expect(p1).toEqual(p2);
  });
});

describe('EpsGatewayAdapter', () => {
  it('fails closed until configured', async () => {
    const eps = new EpsGatewayAdapter();
    await expect(eps.verify()).rejects.toBeInstanceOf(GatewayNotConfiguredError);
    expect(eps.capabilities.refundApi).toBe(false);
    expect(eps.capabilities.disbursement).toBe(false);
  });
});
