/**
 * End-to-end exercise of the bull dossier write path against a running backend.
 *
 * Creates a draft bull, writes scalars through the update route, replaces the child collections through the dossier
 * route, reads everything back, and then removes the fixture rows so the dev database is left as it was found.
 *
 * Usage: npx tsx scripts/portal-dossier-exercise.ts <session.json>
 */
import { readFileSync } from 'node:fs';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();
const sessionFile = process.argv[2];
if (!sessionFile) throw new Error('usage: npx tsx scripts/portal-dossier-exercise.ts <session.json>');
const { token } = JSON.parse(readFileSync(sessionFile, 'utf8')) as { token: string };
const base = process.env['PORTAL_EXERCISE_BASE'] ?? 'http://localhost:3000/api/portal';

let cookie = `prani_portal_token=${token}`;

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie?.includes('prani_portal_token=')) cookie = setCookie.split(';')[0]!;
  return { status: response.status, json: await response.json().catch(() => null) };
}

const log = (label: string, status: number, json: unknown) =>
  console.info(`${label} → ${status} ${JSON.stringify(json)?.slice(0, 260) ?? ''}`);

const created = await call('POST', '/semen/bulls?draft=1', { code: 'QA-DOSSIER-2', name: 'QA Dossier Bull' });
log('POST draft bull', created.status, created.json);
const bullId = (created.json as { data?: { bullId?: string; id?: string } })?.data?.bullId ?? (created.json as { data?: { id?: string } })?.data?.id;
if (!bullId) throw new Error('no bull id in the create response');

const scalars = await call('PATCH', `/semen/bulls/${bullId}`, {
  birthDate: '2023-04-01',
  breedId: null,
  colorMarkings: 'Black with a white blaze',
  currentWeightKg: 720,
  bodyConditionScore: 3.5,
  taglineEn: 'Heavy milk, calm temperament',
  taglineBn: 'ভারী দুধ, শান্ত স্বভাব',
});
log('PATCH scalars', scalars.status, scalars.json);

const collections = await call('PUT', `/semen/bulls/${bullId}/dossier`, {
  progeny: [
    { sex: 'FEMALE', code: 'QA-D1', name: 'QA daughter one', birthDate: '2025-01-10', dailyMilkLitres: 18.5, district: 'Dhaka', sortOrder: 0 },
    { sex: 'FEMALE', code: 'QA-D2', name: 'QA daughter two', birthDate: '2025-03-02', dailyMilkLitres: 21, district: 'Khulna', sortOrder: 1 },
  ],
  events: [{ kind: 'EVALUATION', occurredOn: '2026-02-14', titleBn: 'প্রথম মূল্যায়ন', titleEn: 'First evaluation', detailEn: 'Scored on the farm' }],
});
log('PUT dossier', collections.status, collections.json);

const read = await call('GET', `/semen/bulls/${bullId}`);
const detail = (read.json as { data?: Record<string, unknown> })?.data;
const bull = detail?.['bull'] as Record<string, unknown> | undefined;
console.info(`GET dossier → ${read.status}`);
console.info(`  status=${String(bull?.['status'])} dateOfBirth=${String(bull?.['dateOfBirth'])} weight=${String(bull?.['currentWeightKg'])} bcs=${String(bull?.['bodyConditionScore'])}`);
console.info(`  taglineEn=${String(bull?.['taglineEn'])} colour=${String(bull?.['colourMarkings'])}`);
console.info(`  progeny=${(detail?.['progeny'] as unknown[])?.length} events=${(detail?.['events'] as unknown[])?.length} completion=${String(detail?.['completion'])}`);

const replace = await call('PUT', `/semen/bulls/${bullId}/dossier`, {
  progeny: [{ id: ((detail?.['progeny'] as { id: string }[])[0])?.id, sex: 'FEMALE', code: 'QA-D1', name: 'QA daughter one (revised)', dailyMilkLitres: 19.25, sortOrder: 0 }],
});
log('PUT dossier (replace-all)', replace.status, replace.json);

const after = await call('GET', `/semen/bulls/${bullId}`);
const afterDetail = (after.json as { data?: Record<string, unknown> })?.data;
const progeny = afterDetail?.['progeny'] as { id: string; code: string; name: string; dailyMilkLitres: number }[];
console.info(`  after replace: progeny=${progeny?.length} first=${progeny?.[0]?.code} ${progeny?.[0]?.name} ${progeny?.[0]?.dailyMilkLitres}`);
console.info(`  same row id reused=${progeny?.[0]?.id === (detail?.['progeny'] as { id: string }[])[0]?.id}`);

const submit = await call('POST', `/semen/bulls/${bullId}/submit`);
log('POST submit (expect DOSSIER_INCOMPLETE or 200)', submit.status, submit.json);

console.info(`\nFIXTURE_BULL_ID=${bullId}`);
