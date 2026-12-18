import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// Explicit staging-only HTTP smoke test. Never prints credentials or tokens.
export function validateTarget(raw, confirmed) {
  if (!raw || !confirmed) throw new Error('Provide a staging URL and --confirm-staging.');
  const url = new URL(raw);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const staging = /(^|[.-])(staging|test)([.-]|$)/i.test(url.hostname);
  if ((!local && (!staging || url.protocol !== 'https:')) ||
      !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') {
    throw new Error('Use a loopback origin or an HTTPS staging/test origin.');
  }
  return url.origin;
}

export async function main(args, { env = process.env, fetchImpl = fetch, log = console.log } = {}) {
  const arg = (name) => args[args.indexOf(name) + 1];
  const origin = validateTarget(args.includes('--url') ? arg('--url') : '', args.includes('--confirm-staging'));
  if (!args.includes('--fixture')) throw new Error('Provide --fixture with a staging fixture JSON file.');
  const fixture = JSON.parse(await readFile(arg('--fixture'), 'utf8'));
  let { farmId, animalId } = fixture;
  const { group, animal, amounts } = fixture;
  const createFixture = args.includes('--create-fixture');
  if (createFixture && (!args.includes('--allow-test-writes') || !fixture.farm || !fixture.animalRegistration ||
      !fixture.feedLibrary?.codes?.length || !Number.isFinite(fixture.knownWeightKg) || fixture.knownWeightKg <= 0)) {
    throw new Error('Creating a fixture requires --allow-test-writes, farm, animalRegistration, feedLibrary.codes and knownWeightKg.');
  }
  if ((!createFixture && (!farmId || !animalId)) || !group || !animal?.purpose || !animal?.breedGroup ||
      !Array.isArray(amounts) || !amounts.length ||
      amounts.some((a) => !a.code || !Number.isFinite(a.asFedKgPerDay) || a.asFedKgPerDay <= 0)) {
    throw new Error('Fixture requires farmId, animalId, group, animal and positive amounts.');
  }
  const identifier = env.PD_STAGING_IDENTIFIER;
  const password = env.PD_STAGING_PASSWORD;
  if (!identifier || !password) throw new Error('Provide staging credentials through the process environment.');
  let token;
  async function call(method, path, body, authenticated = true) {
    const response = await fetchImpl(origin + '/api/mobile' + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(45000),
      headers: { ...(body ? { 'content-type': 'application/json' } : {}),
        ...(authenticated && token ? { authorization: 'Bearer ' + token } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let result;
    try { result = await response.json(); } catch { throw new Error(method + ' ' + path.split('?')[0] + ' returned non-JSON.'); }
    if (!response.ok || !result.ok) {
      throw new Error(method + ' ' + path.split('?')[0] + ' failed: ' + response.status + ' ' + (result.error?.code ?? 'UNKNOWN'));
    }
    return result.data;
  }
  const step = async (name, fn) => { const value = await fn(); log('PASS ' + name); return value; };
  const login = await step('login', () => call('POST', '/auth/login', { identifier, password }, false));
  token = login.accessToken;
  assert.ok(token, 'Login did not return an access token.');
  if (createFixture) {
    const createdFarm = await step('farm registration', () => call('POST', '/farms', fixture.farm));
    farmId = createdFarm.farm.id;
    const createdAnimal = await step('animal registration', () => call('POST', '/animals', {
      ...fixture.animalRegistration, farmId,
    }));
    animalId = createdAnimal.animal.id;
    assert.ok(farmId && animalId, 'Registration did not return identifiers.');
    await step('confirmed weight', () => call('POST', '/animals/' + encodeURIComponent(animalId) + '/weight', {
      method: 'KNOWN', weightKg: fixture.knownWeightKg,
    }));
  }
  await step('farm ownership', async () => {
    const { farms } = await call('GET', '/farms');
    assert.ok(farms.some((f) => f.id === farmId), 'Fixture farm not owned by staging account.');
  });
  await step('animal ownership', async () => {
    const { animals } = await call('GET', '/animals?farmId=' + encodeURIComponent(farmId));
    assert.ok(animals.some((a) => a.id === animalId), 'Fixture animal not in fixture farm.');
  });
  if (createFixture) {
    await step('feed library setup', () => call('PUT', '/feed/farm-list', fixture.feedLibrary));
  }
  await step('feed library', () => call('GET', '/feed/farm-list'));
  await step('current ration analysis', () => call('POST', '/feed/analyze', {
    livestockId: animalId, animal, amounts, includeSuggestions: true,
  }));
  await step('section formula preview', async () => {
    const preview = await call('POST', '/feed/section-formula', { farmId, group, save: false });
    assert.ok(preview.formula?.animals?.some((a) => a.animalId === animalId),
      'Fixture animal is not covered by the section formula.');
  });
  await step('today read', () => call('GET', '/feed/today?farmId=' + encodeURIComponent(farmId)));
  await step('inventory read', () => call('GET', '/feed/store'));
  if (!args.includes('--allow-test-writes')) {
    log('SKIP ration save, feeding and inventory writes (requires --allow-test-writes).');
    return;
  }
  await step('individual ration save', () => call('POST', '/feed/plan', {
    livestockId: animalId, tier: 'BALANCED', animal,
  }));
  await step('section formula save', () => call('POST', '/feed/section-formula', { farmId, group, save: true }));
  await step('section formula persisted', async () => {
    const result = await call('GET', '/feed/section-formula?farmId=' + encodeURIComponent(farmId) + '&group=' + encodeURIComponent(group));
    assert.ok(result.saved?.formula, 'Section formula was not returned after saving.');
  });
  const today = await call('GET', '/feed/today?farmId=' + encodeURIComponent(farmId));
  assert.ok(today.groups?.some((g) => g.group === group && g.animals?.some((a) => a.animalId === animalId)),
    'Saved feeding plan does not cover the fixture animal.');
  const slot = today.slots.find((s) => !s.fed);
  assert.ok(slot, 'Use a dedicated fixture farm with an unconfirmed feeding slot.');
  await step('feeding confirmation', () => call('POST', '/feed/today', { farmId, slot: slot.index, fed: true }));
  await step('feeding persisted', async () => {
    const updated = await call('GET', '/feed/today?farmId=' + encodeURIComponent(farmId));
    assert.ok(updated.slots.some((s) => s.index === slot.index && s.fed));
  });
  const entry = { feedCode: amounts[0].code, kind: 'PURCHASE', qtyKg: 1, unitPriceTk: 1,
    farmId, idempotencyKey: 'staging-' + randomUUID() };
  const purchase = await step('inventory purchase', () => call('POST', '/feed/store/ledger', entry));
  await step('purchase idempotency', async () => {
    const repeated = await call('POST', '/feed/store/ledger', entry);
    assert.equal(repeated.id, purchase.id);
    assert.equal(repeated.repeated, true);
  });
  await step('ledger persistence', async () => {
    const { entries } = await call('GET', '/feed/store/ledger');
    assert.ok(entries.some((e) => e.id === purchase.id));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error('FAIL ' + error.message);
    process.exitCode = 1;
  });
}
