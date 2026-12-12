/**
 * Payment gateway port. The EPS adapter implements this once EPS official documentation and sandbox
 * credentials are confirmed. Optional capabilities are declared, never assumed (doc 05 §1).
 */

export type GatewayCapabilities = {
  /** Gateway exposes a server-side refund API. */
  refundApi: boolean;
  /** Gateway sends signed server-to-server webhooks. */
  webhook: boolean;
  /** Gateway can disburse money to a third party (needed for automated doctor payouts). */
  disbursement: boolean;
};

export type InitializeInput = {
  merchantTransactionId: string;
  amountPoisha: bigint;
  currency: 'BDT';
  customerId: string;
  description: string;
};

export type InitializeResult = { redirectUrl: string; gatewayTransactionId?: string };

export type VerifyResult = {
  merchantTransactionId: string;
  status: 'CAPTURED' | 'FAILED' | 'PENDING';
  amountPoisha: bigint;
  currency: string;
  gatewayTransactionId?: string;
};

export interface PaymentGatewayAdapter {
  readonly provider: string;
  readonly capabilities: GatewayCapabilities;
  initialize(input: InitializeInput): Promise<InitializeResult>;
  /** Must be called server-to-server. Never trust the browser return URL. */
  verify(merchantTransactionId: string): Promise<VerifyResult>;
  refund?(args: { merchantTransactionId: string; amountPoisha: bigint; idempotencyKey: string }): Promise<{ refundRef: string }>;
  disburse?(args: { payeeReference: string; amountPoisha: bigint; idempotencyKey: string }): Promise<{ payoutRef: string }>;
}

export class GatewayNotConfiguredError extends Error {
  constructor(provider: string) {
    super(`${provider} gateway is not configured`);
    this.name = 'GatewayNotConfiguredError';
  }
}

/** Deterministic in-memory adapter for development and tests. Never touches real money. */
export class FakeGatewayAdapter implements PaymentGatewayAdapter {
  readonly provider = 'FAKE';
  readonly capabilities: GatewayCapabilities = { refundApi: true, webhook: false, disbursement: true };
  private readonly txns = new Map<string, VerifyResult>();
  private readonly refunds = new Map<string, string>();
  private readonly payouts = new Map<string, string>();

  constructor(private readonly nextStatus: VerifyResult['status'] = 'CAPTURED') {}

  async initialize(input: InitializeInput): Promise<InitializeResult> {
    this.txns.set(input.merchantTransactionId, {
      merchantTransactionId: input.merchantTransactionId,
      status: this.nextStatus,
      amountPoisha: input.amountPoisha,
      currency: input.currency,
      gatewayTransactionId: `fake_${input.merchantTransactionId}`,
    });
    return { redirectUrl: `https://fake-gateway.invalid/pay/${input.merchantTransactionId}` };
  }

  async verify(merchantTransactionId: string): Promise<VerifyResult> {
    const t = this.txns.get(merchantTransactionId);
    if (!t) return { merchantTransactionId, status: 'FAILED', amountPoisha: 0n, currency: 'BDT' };
    return t;
  }

  async refund({ merchantTransactionId, idempotencyKey }: { merchantTransactionId: string; amountPoisha: bigint; idempotencyKey: string }) {
    const existing = this.refunds.get(idempotencyKey);
    if (existing) return { refundRef: existing };
    const ref = `fake_refund_${merchantTransactionId}`;
    this.refunds.set(idempotencyKey, ref);
    return { refundRef: ref };
  }

  async disburse({ payeeReference, idempotencyKey }: { payeeReference: string; amountPoisha: bigint; idempotencyKey: string }) {
    const existing = this.payouts.get(idempotencyKey);
    if (existing) return { payoutRef: existing };
    const ref = `fake_payout_${payeeReference}`;
    this.payouts.set(idempotencyKey, ref);
    return { payoutRef: ref };
  }
}

/** Placeholder until EPS documentation is confirmed. Fails closed. */
export class EpsGatewayAdapter implements PaymentGatewayAdapter {
  readonly provider = 'EPS';
  readonly capabilities: GatewayCapabilities = { refundApi: false, webhook: false, disbursement: false };
  async initialize(): Promise<InitializeResult> {
    throw new GatewayNotConfiguredError('EPS');
  }
  async verify(): Promise<VerifyResult> {
    throw new GatewayNotConfiguredError('EPS');
  }
}
