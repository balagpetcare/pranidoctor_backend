import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { EpsGateway, epsHash, mapEpsStatus, readEpsConfig, type EpsConfig } from './eps-gateway.js';

const cfg: EpsConfig = {
  baseUrl: 'https://sandbox.example',
  merchantId: 'm-1',
  storeId: 's-1',
  userName: 'user@example.com',
  password: 'pw',
  hashKey: 'secret-key',
  returnBaseUrl: 'http://api.local/api/telemed',
};

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function fakeFetch(handlers: Record<string, () => unknown>, calls: Call[]): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    const h = handlers[path];
    if (!h) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(h()), { status: 200 });
  }) as typeof fetch;
}

const tokenOk = () => ({ token: 'tok-1', expireDate: '2030-01-01T00:00:00', errorMessage: null, errorCode: null });

describe('epsHash', () => {
  it('is Base64 HMAC-SHA512 keyed with the UTF-8 hash key', () => {
    const expected = createHmac('sha512', Buffer.from('k', 'utf8')).update('v', 'utf8').digest('base64');
    expect(epsHash('k', 'v')).toBe(expected);
    expect(epsHash('k', 'v')).toHaveLength(88);
  });
});

describe('mapEpsStatus', () => {
  it('only treats an explicit success as captured', () => {
    expect(mapEpsStatus('Success')).toBe('CAPTURED');
    expect(mapEpsStatus('Failed')).toBe('FAILED');
    expect(mapEpsStatus('Cancelled')).toBe('FAILED');
    expect(mapEpsStatus('Pending')).toBe('PENDING');
    expect(mapEpsStatus('SomethingNew')).toBe('PENDING');
    expect(mapEpsStatus(null)).toBe('PENDING');
  });
});

describe('readEpsConfig', () => {
  it('returns null when a credential is missing', () => {
    expect(readEpsConfig({ EPS_MERCHANT_ID: 'x' } as NodeJS.ProcessEnv)).toBeNull();
  });
  it('uses the sandbox URL unless EPS_ENV=live', () => {
    const env = { EPS_MERCHANT_ID: 'm', EPS_STORE_ID: 's', EPS_USERNAME: 'u', EPS_PASSWORD: 'p', EPS_HASH_KEY: 'h', PORT: '4000' } as NodeJS.ProcessEnv;
    expect(readEpsConfig(env)?.baseUrl).toBe('https://sandboxpgapi.eps.com.bd');
    expect(readEpsConfig({ ...env, EPS_ENV: 'live' })?.baseUrl).toBe('https://pgapi.eps.com.bd');
    expect(readEpsConfig(env)?.returnBaseUrl).toBe('http://localhost:4000/api/telemed');
  });
});

describe('EpsGateway', () => {
  it('gets a token once, signs requests and returns the payment page', async () => {
    const calls: Call[] = [];
    const g = new EpsGateway(cfg, {
      fetch: fakeFetch(
        {
          '/v1/Auth/GetToken': tokenOk,
          '/v1/EPSEngine/InitializeEPS': () => ({ TransactionId: 'T1', RedirectURL: 'https://pg.eps.com.bd/PG?data=T1', ErrorMessage: '', ErrorCode: null }),
        },
        calls,
      ),
      now: () => new Date('2026-12-12T00:00:00Z'),
    });
    const r = await g.initialize({ merchantTransactionId: 'PD123', amountPoisha: 150000n, currency: 'BDT', customerId: 'u1', description: 'Online consultation' });
    expect(r.redirectUrl).toBe('https://pg.eps.com.bd/PG?data=T1');
    expect(r.gatewayTransactionId).toBe('T1');

    const [tokenCall, initCall] = calls;
    expect(tokenCall?.headers['x-hash']).toBe(epsHash('secret-key', 'user@example.com'));
    expect(initCall?.headers['x-hash']).toBe(epsHash('secret-key', 'PD123'));
    expect(initCall?.headers.Authorization).toBe('Bearer tok-1');
    const body = initCall?.body as Record<string, unknown>;
    expect(body.totalAmount).toBe(1500);
    expect(body.merchantTransactionId).toBe('PD123');
    expect(body.storeId).toBe('s-1');
    expect(String(body.successUrl)).toContain('/api/telemed/payments/return?merchantTransactionId=PD123');
    expect(String(body.failUrl)).toContain('outcome=fail');

    // second call reuses the cached token
    await g.initialize({ merchantTransactionId: 'PD124', amountPoisha: 100n, currency: 'BDT', customerId: 'u1', description: 'x' });
    expect(calls.filter((c) => c.url.endsWith('/v1/Auth/GetToken'))).toHaveLength(1);
  });

  it('verify reads the status from EPS and parses the amount', async () => {
    const calls: Call[] = [];
    const g = new EpsGateway(cfg, {
      fetch: fakeFetch(
        {
          '/v1/Auth/GetToken': tokenOk,
          '/v1/EPSEngine/CheckMerchantTransactionStatus': () => ({ MerchantTransactionId: 'PD123', Status: 'Success', TotalAmount: '1500.00' }),
        },
        calls,
      ),
    });
    const v = await g.verify('PD123');
    expect(v).toMatchObject({ merchantTransactionId: 'PD123', status: 'CAPTURED', amountPoisha: 150000n, currency: 'BDT' });
    expect(calls[1]?.url).toContain('merchantTransactionId=PD123');
    expect(calls[1]?.headers['x-hash']).toBe(epsHash('secret-key', 'PD123'));
  });

  it('an unknown or unreadable status never counts as paid', async () => {
    const g = new EpsGateway(cfg, {
      fetch: fakeFetch({ '/v1/Auth/GetToken': tokenOk, '/v1/EPSEngine/CheckMerchantTransactionStatus': () => ({ Status: 'Weird', TotalAmount: 'abc' }) }, []),
    });
    const v = await g.verify('PD9');
    expect(v.status).toBe('PENDING');
    expect(v.amountPoisha).toBe(0n);
  });

  it('fails clearly when EPS gives no token or no payment page', async () => {
    const noToken = new EpsGateway(cfg, { fetch: fakeFetch({ '/v1/Auth/GetToken': () => ({ token: null, errorMessage: 'bad login' }) }, []) });
    await expect(noToken.verify('x')).rejects.toThrow('bad login');
    const noPage = new EpsGateway(cfg, {
      fetch: fakeFetch({ '/v1/Auth/GetToken': tokenOk, '/v1/EPSEngine/InitializeEPS': () => ({ RedirectURL: null, ErrorMessage: 'store blocked' }) }, []),
    });
    await expect(noPage.initialize({ merchantTransactionId: 'a', amountPoisha: 100n, currency: 'BDT', customerId: 'u', description: 'd' })).rejects.toThrow('store blocked');
  });

  it('declares no refund API and no webhook', () => {
    expect(new EpsGateway(cfg).capabilities).toEqual({ refundApi: false, webhook: false });
  });
});
