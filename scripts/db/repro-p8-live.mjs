// Live P8 verification: reproduce the booking failure path against the local dev server.
const BASE = 'http://127.0.0.1:3000';
const DOCTOR = 'cmw59bkuw00032g8obep3w4r6'; // Dr. Bala G (group-code offerings)
const PATIENT = 'cmxkk3fxu000glk8ohm4tlxon'; // active customer
const headers = { 'content-type': 'application/json', 'x-dev-user-id': PATIENT };

async function get(path) {
  const r = await fetch(BASE + path, { headers });
  let body = null;
  try { body = await r.json(); } catch { /* ignore */ }
  console.log(`GET ${path} -> ${r.status}`);
  return { status: r.status, body };
}
async function post(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body) });
  let j = null;
  try { j = await r.json(); } catch { /* ignore */ }
  console.log(`POST /appointments -> ${r.status}`, JSON.stringify(j));
  return { status: r.status, body: j };
}

// 1. Profile & state (instantAvailable gating)
const profile = await get(`/api/telemed/doctors/${DOCTOR}`);
console.log('profile keys:', Object.keys(profile.body ?? {}).join(','));
console.log('instantAvailable:', profile.body?.instantAvailable, '| online:', profile.body?.online);

// 2. animal-services -> lists species per offering (P8 source of group codes)
const animals = await get(`/api/telemed/doctors/${DOCTOR}/animal-services`);
const speciesList = [...new Set((animals.body?.offerings ?? []).map(o => o.species))];
console.log('animal-services offered species (unique):', JSON.stringify(speciesList));

// 3. First future slot
const slots = await get(`/api/telemed/doctors/${DOCTOR}/slots`);
const first = slots.body?.slots?.[0];
console.log('first slot:', first);
if (!first) { console.log('NO SLOT — cannot reproduce booking'); process.exit(1); }

// 4. Reproduction A: booking with a GROUP CODE species (cattle_goat) -> must be a hard 422 now.
await post('/api/telemed/appointments', {
  doctorProfileId: DOCTOR, start: first, problem: 'গরুর জ্বর, পরামর্শ দরকার',
  offeringId: animals.body.offerings.find(o => o.species === 'cattle_goat')?.offeringId,
  animalSpeciesCode: 'cattle_goat',
});

// 5. Reproduction B: valid booking with a real catalog species (cat) -> must reach payment (201/503), not 409 SERVICE_UNAVAILABLE.
const catOffering = animals.body.offerings.find(o => o.species === 'cat');
if (catOffering) {
  await post('/api/telemed/appointments', {
    doctorProfileId: DOCTOR, start: first, problem: 'বিড়ালের ডায়রিয়া',
    offeringId: catOffering.offeringId, animalSpeciesCode: 'cat',
  });
} else {
  console.log('no cat offering on this doctor; skipping valid-case');
}
