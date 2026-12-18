/**
 * EPS (Easy Payment System, eps.com.bd) receive-only adapter, written from the official
 * "EPS Sandbox Merchant API Integration Guide V4" and its Postman collection.
 *
 *   POST /v1/Auth/GetToken                                  x-hash = HMAC(userName)
 *   POST /v1/EPSEngine/InitializeEPS                        x-hash = HMAC(merchantTransactionId), Bearer token
 *   GET  /v1/EPSEngine/CheckMerchantTransactionStatus?...   x-hash = HMAC(merchantTransactionId), Bearer token
 *
 * HMAC = HMAC-SHA512, key = UTF-8 bytes of the hash key, output Base64.
 * EPS is used ONLY to receive payments. The guide documents no refund API, so refunds never go through here
 * (they go to the customer's wallet). The browser return URL is never trusted: status is always re-read server-to-server.
 */
import { createHmac } from 'node:crypto';

import { bdtToPoisha, poishaToBdt } from '../ledger/journal.js';
import {
  GatewayNotConfiguredError,
  type GatewayCapabilities,
  type InitializeInput,
  type InitializeResult,
  type PaymentGatewayAdapter,
  type VerifyResult,
} from './gateway.js';

export type EpsConfig = {
  baseUrl: string;
  merchantId: string;
  storeId: string;
  userName: string;
  password: string;
  hashKey: string;
  /** Public base of this API, used to build success/fail/cancel return URLs, e.g. https://api.example.com/api/telemed */
  returnBaseUrl: string;
};

export type EpsCustomer = { name: string; email: string; phone: string };

export type EpsDeps = {
  fetch?: typeof fetch;
  now?: () => Date;
  /** Contact details EPS requires on every payment. Missing values fall back to neutral placeholders. */
  customerLookup?: (customerId: string) => Promise<Partial<EpsCustomer> | null>;
};

const DEFAULT_SANDBOX_URL = 'https://sandboxpgapi.eps.com.bd';
const DEFAULT_LIVE_URL = 'https://pgapi.eps.com.bd';
/** Guide: TransactionTypeId 1 = Web. Payment runs inside the app's web view, so it is a web checkout. */
const TRANSACTION_TYPE_WEB = 1;

/** Reads the EPS settings from the environment; null when anything required is missing. */
export function readEpsConfig(env: NodeJS.ProcessEnv): EpsConfig | null {
  const live = (env.EPS_ENV ?? 'sandbox').toLowerCase() === 'live';
  const baseUrl = live ? (env.EPS_LIVE_BASE_URL ?? DEFAULT_LIVE_URL) : (env.EPS_SANDBOX_BASE_URL ?? DEFAULT_SANDBOX_URL);
  const merchantId = env.EPS_MERCHANT_ID;
  const storeId = env.EPS_STORE_ID;
  const userName = env.EPS_USERNAME;
  const password = env.EPS_PASSWORD;
  const hashKey = env.EPS_HASH_KEY;
  if (!merchantId || !storeId || !userName || !password || !hashKey) return null;
  const publicBase = env.TELEMED_PUBLIC_BASE_URL ?? `http://localhost:${env.PORT ?? '3000'}`;
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    merchantId,
    storeId,
    userName,
    password,
    hashKey,
    returnBaseUrl: `${publicBase.replace(/\/+$/, '')}/api/telemed`,
  };
}

export function epsHash(hashKey: string, value: string): string {
  return createHmac('sha512', Buffer.from(hashKey, 'utf8')).update(value, 'utf8').digest('base64');
}

export class EpsGatewayError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'EpsGatewayError';
  }
}

type TokenResponse = { token?: string | null; expireDate?: string | null; errorMessage?: string | null; errorCode?: string | null };
type InitResponse = { TransactionId?: string | null; RedirectURL?: string | null; ErrorMessage?: string | null; ErrorCode?: string | null };
type StatusResponse = {
  MerchantTransactionId?: string | null;
  Status?: string | null;
  TotalAmount?: string | number | null;
  ErrorMessage?: string | null;
};

/** Maps EPS wording to our three states. Anything not clearly successful is never treated as paid. */
export function mapEpsStatus(status: string | null | undefined): VerifyResult['status'] {
  const s = (status ?? '').trim().toLowerCase();
  if (s === 'success' || s === 'successful' || s === 'completed' || s === 'paid') return 'CAPTURED';
  if (s === 'failed' || s === 'fail' || s === 'cancel' || s === 'cancelled' || s === 'canceled' || s === 'declined' || s === 'rejected' || s === 'expired') {
    return 'FAILED';
  }
  return 'PENDING';
}

export class EpsGateway implements PaymentGatewayAdapter {
  readonly provider = 'EPS';
  readonly capabilities: GatewayCapabilities = { refundApi: false, webhook: false };
  private token: { value: string; expiresAt: number } | null = null;
  private readonly doFetch: typeof fetch;
  private readonly now: () => Date;

  constructor(
    private readonly cfg: EpsConfig,
    private readonly deps: EpsDeps = {},
  ) {
    this.doFetch = deps.fetch ?? fetch;
    this.now = deps.now ?? (() => new Date());
  }

  private async call<T>(method: 'GET' | 'POST', path: string, headers: Record<string, string>, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.doFetch(`${this.cfg.baseUrl}${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new EpsGatewayError('EPS is not reachable', 'NETWORK');
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      /* non-JSON error body */
    }
    if (!res.ok) throw new EpsGatewayError(`EPS responded with HTTP ${res.status}`, String(res.status));
    return json as T;
  }

  private async getToken(): Promise<string> {
    const t = this.token;
    if (t && t.expiresAt - 60_000 > this.now().getTime()) return t.value;
    const r = await this.call<TokenResponse>('POST', '/v1/Auth/GetToken', { 'x-hash': epsHash(this.cfg.hashKey, this.cfg.userName) }, {
      userName: this.cfg.userName,
      password: this.cfg.password,
    });
    if (!r.token) throw new EpsGatewayError(r.errorMessage ?? 'EPS did not return a token', r.errorCode ?? null);
    const exp = r.expireDate ? Date.parse(r.expireDate.endsWith('Z') ? r.expireDate : `${r.expireDate}Z`) : NaN;
    // If EPS gives no usable expiry, keep the token for a short time only.
    this.token = { value: r.token, expiresAt: Number.isFinite(exp) ? exp : this.now().getTime() + 5 * 60_000 };
    return r.token;
  }

  async initialize(input: InitializeInput): Promise<InitializeResult> {
    const token = await this.getToken();
    const c = (await this.deps.customerLookup?.(input.customerId)) ?? {};
    const id = input.merchantTransactionId;
    const back = (outcome: string) =>
      `${this.cfg.returnBaseUrl}/payments/return?merchantTransactionId=${encodeURIComponent(id)}&outcome=${outcome}`;
    const amount = poishaToBdt(input.amountPoisha);
    const r = await this.call<InitResponse>(
      'POST',
      '/v1/EPSEngine/InitializeEPS',
      { 'x-hash': epsHash(this.cfg.hashKey, id), Authorization: `Bearer ${token}` },
      {
        merchantId: this.cfg.merchantId,
        storeId: this.cfg.storeId,
        CustomerOrderId: id,
        merchantTransactionId: id,
        transactionTypeId: TRANSACTION_TYPE_WEB,
        financialEntityId: 0,
        transitionStatusId: 0,
        totalAmount: Number(amount),
        ipAddress: '127.0.0.1',
        version: '1',
        successUrl: back('success'),
        failUrl: back('fail'),
        cancelUrl: back('cancel'),
        customerName: c.name ?? 'PraniDoctor Customer',
        customerEmail: c.email ?? 'noreply@pranidoctor.com',
        CustomerAddress: 'Bangladesh',
        CustomerCity: 'Dhaka',
        CustomerState: 'Dhaka',
        CustomerPostcode: '1000',
        CustomerCountry: 'BD',
        CustomerPhone: c.phone ?? '01700000000',
        ShippingMethod: 'NO',
        NoOfItem: '1',
        ProductName: input.description.slice(0, 100),
        ProductProfile: 'service',
        ProductCategory: 'Telemedicine',
      },
    );
    if (!r.RedirectURL) throw new EpsGatewayError(r.ErrorMessage ?? 'EPS did not return a payment page', r.ErrorCode ?? null);
    return { redirectUrl: r.RedirectURL.replace(/\s+/g, ''), returnUrl: back('success'),
      ...(r.TransactionId ? { gatewayTransactionId: r.TransactionId } : {}) };
  }

  async verify(merchantTransactionId: string): Promise<VerifyResult> {
    const token = await this.getToken();
    const r = await this.call<StatusResponse>(
      'GET',
      `/v1/EPSEngine/CheckMerchantTransactionStatus?merchantTransactionId=${encodeURIComponent(merchantTransactionId)}`,
      { 'x-hash': epsHash(this.cfg.hashKey, merchantTransactionId), Authorization: `Bearer ${token}` },
    );
    let amountPoisha = 0n;
    try {
      amountPoisha = bdtToPoisha(String(r.TotalAmount ?? '0'));
    } catch {
      amountPoisha = 0n;
    }
    return {
      merchantTransactionId: r.MerchantTransactionId ?? merchantTransactionId,
      status: mapEpsStatus(r.Status),
      amountPoisha,
      currency: 'BDT',
    };
  }
}

export { GatewayNotConfiguredError };
