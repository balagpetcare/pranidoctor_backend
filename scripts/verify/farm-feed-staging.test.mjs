import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { main, validateTarget } from './farm-feed-staging.mjs';

test('rejects unconfirmed, production, insecure and credential-bearing origins', () => {
  for (const url of ['https://example.com', 'http://staging.example.com',
    'https://user:pass@staging.example.com', 'https://staging.example.com/api',
    'https://staging.example.com/?x=1']) {
    assert.throws(() => validateTarget(url, true));
  }
  assert.throws(() => validateTarget('http://localhost:3000', false));
  assert.equal(validateTarget('http://localhost:3000', true), 'http://localhost:3000');
  assert.equal(validateTarget('https://staging.example.com', true), 'https://staging.example.com');
});

const fixture = fileURLToPath(new URL('./farm-feed-staging.example.json', import.meta.url));
const args = ['--url', 'http://localhost:3000', '--confirm-staging', '--fixture', fixture];
const env = { PD_STAGING_IDENTIFIER: 'test', PD_STAGING_PASSWORD: 'test' };

function mockApi() {
  const calls = [];
  let fed = false;
  const fetchImpl = async (url, options) => {
    const path = new URL(url).pathname.replace('/api/mobile', '');
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ path, method: options.method, body });
    let data = {};
    if (path === '/auth/login') data = { accessToken: 'test-token' };
    if (path === '/farms') data = { farms: [{ id: 'REPLACE_WITH_STAGING_FARM_ID' }] };
    if (path === '/animals') data = { animals: [{ id: 'REPLACE_WITH_STAGING_ANIMAL_ID' }] };
    if (path === '/feed/today') {
      if (options.method === 'POST') fed = body.fed;
      data = { slots: [{ index: 0, fed }], groups: [{ group: 'DAIRY',
        animals: [{ animalId: 'REPLACE_WITH_STAGING_ANIMAL_ID' }] }] };
    }
    if (path === '/feed/section-formula') {
      const formula = { animals: [{ animalId: 'REPLACE_WITH_STAGING_ANIMAL_ID' }] };
      data = { formula, saved: { formula } };
    }
    if (path === '/feed/store/ledger') data = options.method === 'GET'
      ? { entries: [{ id: 'purchase-1' }] }
      : { id: 'purchase-1', repeated: calls.filter((c) => c.path === path && c.method === 'POST').length > 1 };
    return Response.json({ ok: true, data });
  };
  return { calls, fetchImpl };
}

test('default run skips explicit business writes', async () => {
  const api = mockApi();
  await main(args, { ...api, env, log: () => {} });
  assert.ok(!api.calls.some((c) => c.path === '/feed/plan' || c.path === '/feed/store/ledger'));
  assert.ok(!api.calls.some((c) => c.body?.save === true || c.body?.fed === true));
});

test('opt-in run exercises save, feeding and ledger idempotency', async () => {
  const api = mockApi();
  await main([...args, '--allow-test-writes'], { ...api, env, log: () => {} });
  assert.ok(api.calls.some((c) => c.path === '/feed/plan'));
  assert.ok(api.calls.some((c) => c.path === '/feed/today' && c.body?.fed));
  const purchases = api.calls.filter((c) => c.path === '/feed/store/ledger' && c.method === 'POST');
  assert.equal(purchases.length, 2);
  assert.equal(purchases[0].body.idempotencyKey, purchases[1].body.idempotencyKey);
});

test('stops before requests without staging credentials', async () => {
  const api = mockApi();
  await assert.rejects(main(args, { ...api, env: {}, log: () => {} }), /credentials/);
  assert.equal(api.calls.length, 0);
});
