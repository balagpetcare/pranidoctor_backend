/**
 * Payment gateway abstraction. The real gateway (bKash / SSLCommerz / ...) is not chosen yet:
 * implement `PaymentProvider` for it and return it from `getPaymentProvider()`.
 *
 *   PAYMENT_PROVIDER=mock → captures instantly (development / staging only)
 *   PAYMENT_PROVIDER=none → gateway payments are refused (default in production)
 *
 * Wallet payments never touch the provider.
 */
export type ChargeInput = {
  paymentId: string;
  serviceRequestId: string;
  customerUserId: string;
  amountBdt: number;
};

export type ChargeResult =
  | { status: 'CAPTURED'; externalId: string }
  | { status: 'PENDING'; externalId: string; redirectUrl: string }
  | { status: 'FAILED'; reason: string };

export interface PaymentProvider {
  readonly name: string;
  createCharge(input: ChargeInput): Promise<ChargeResult>;
}

const mockProvider: PaymentProvider = {
  name: 'mock',
  async createCharge(input) {
    return { status: 'CAPTURED', externalId: `mock_${input.paymentId}` };
  },
};

const noProvider: PaymentProvider = {
  name: 'none',
  async createCharge() {
    return { status: 'FAILED', reason: 'GATEWAY_NOT_CONFIGURED' };
  },
};

export function getPaymentProvider(env: NodeJS.ProcessEnv = process.env): PaymentProvider {
  const raw = env['PAYMENT_PROVIDER']?.trim().toLowerCase();
  if (raw === 'mock') return env['NODE_ENV'] === 'production' ? noProvider : mockProvider;
  if (raw === 'none') return noProvider;
  return env['NODE_ENV'] === 'production' ? noProvider : mockProvider;
}
