#!/usr/bin/env node
/**
 * Moves legacy doctor offerings to the mode -> species -> service catalog.
 *
 * - A live doctor row that carries a group code or several species becomes one row per exact
 *   species the doctor is approved for, with the same price, booking modes and approval.
 *   A species that already has the same service (or, online, any consultation) is skipped.
 *   A paused row becomes paused rows, so nothing is switched on by this script.
 * - The old row is archived (isActive=false, adminHidden=true, archivedAt=now), never deleted,
 *   so bookings, reviews and images keep pointing at it. A row with no approved species is
 *   left untouched and reported.
 * - Titles starting with "[consult-check]" are end-to-end test fixtures and are archived.
 *
 * Default is a dry run. `--apply` writes in one transaction after saving a JSON backup of every
 * touched row. Running it again changes nothing.
 *
 *   node scripts/db/restructure-doctor-services.mjs [--apply] [--out report.json]
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

loadDotenv({ path: '.env', override: false, quiet: true });
const APPLY = process.argv.includes('--apply');
const outAt = process.argv.indexOf('--out');
const out = resolve(outAt >= 0 ? process.argv[outAt + 1] ?? '' :
  `backups/doctor-services-${APPLY ? 'apply' : 'dryrun'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);

const GROUPS = { cattle_goat: ['cow', 'goat'], poultry_duck: ['hen', 'duck'] };
const TRACK = { CATTLE_GOAT: 'cattle_goat', POULTRY_DUCK: 'poultry_duck' };
const LABEL = { cow: 'গরু', goat: 'ছাগল', hen: 'মুরগি', duck: 'হাঁস', cat: 'বিড়াল', dog: 'কুকুর', rabbit: 'খরগোশ',
  reptile: 'সরীসৃপ', other_pet: 'অন্যান্য পোষা প্রাণী' };
const FIXTURE = '[consult-check]';

if (!process.env['DATABASE_URL']) throw new Error('DATABASE_URL missing');
const client = new Client({ connectionString: process.env['DATABASE_URL'] });
await client.connect();
try {
  await client.query('BEGIN');
  const { rows } = await client.query(
    `SELECT * FROM "ProviderServiceOffering" WHERE kind = 'DOCTOR' AND "archivedAt" IS NULL ORDER BY "providerId", "createdAt", id FOR UPDATE`);
  const { rows: tracks } = await client.query(`SELECT "doctorProfileId", kind, "petSpecies" FROM "DoctorTrack" WHERE status = 'ACTIVE'`);
  const { rows: dup } = await client.query(`SELECT "offeringId", count(*)::int AS n FROM "ServiceRequest" WHERE "offeringId" IS NOT NULL GROUP BY 1`);
  const bookings = new Map(dup.map((r) => [r.offeringId, r.n]));

  const approved = new Map();
  for (const t of tracks) {
    const set = approved.get(t.doctorProfileId) ?? new Set();
    // The generic "bird" stands for all birds; priced rows name the bird itself.
    for (const s of t.kind === 'PET' ? t.petSpecies : GROUPS[TRACK[t.kind]] ?? []) if (s !== 'bird') set.add(s);
    approved.set(t.doctorProfileId, set);
  }
  /** Exact species a row stands for, limited to the doctor's approvals. */
  const speciesOf = (row) => {
    const mine = [...(approved.get(row.providerId) ?? [])];
    const exact = row.species.filter((s) => !['cattle_goat', 'poultry_duck', 'pet', 'bird'].includes(s));
    const farm = new Set(['cow', 'goat', 'hen', 'duck']);
    const covered = new Set(exact);
    for (const [group, members] of Object.entries(GROUPS)) if (row.species.includes(group) && !exact.some((s) => members.includes(s))) members.forEach((s) => covered.add(s));
    if (row.species.includes('bird')) mine.filter((s) => s.startsWith('bird_')).forEach((s) => covered.add(s));
    else if (row.species.includes('pet') && !exact.some((s) => !farm.has(s))) mine.filter((s) => !farm.has(s)).forEach((s) => covered.add(s));
    return mine.filter((s) => covered.has(s));
  };
  const isExact = (row) => row.species.length === 1 && !['cattle_goat', 'poultry_duck', 'pet', 'bird'].includes(row.species[0]);
  const serviceKey = (row, s) => `${row.providerId}|${row.mode}|${s}|${row.mode === 'ONLINE_CONSULTATION' ? '' : row.catalogId ?? row.title}`;

  const fixtures = rows.filter((r) => r.title.startsWith(FIXTURE));
  const live = rows.filter((r) => !r.title.startsWith(FIXTURE));
  const keysOf = (list) => new Set(list.filter(isExact).map((r) => serviceKey(r, r.species[0])));
  const active = keysOf(live.filter((r) => r.isActive));
  const any = keysOf(live);
  // Rows that name their species beat group rows, so an explicit price wins.
  const legacy = live.filter((r) => !isExact(r))
    .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.species.length - b.species.length);

  const create = [], archive = [], unresolved = [];
  for (const row of legacy) {
    const targets = speciesOf(row);
    if (!targets.length) { unresolved.push({ row, reason: 'no approved species' }); continue; }
    const missing = targets.filter((code) => !(row.isActive ? active : any).has(serviceKey(row, code)));
    if (missing.length && row.adminHidden) { unresolved.push({ row, reason: 'hidden by an admin' }); continue; }
    for (const code of missing) {
      const key = serviceKey(row, code);
      any.add(key);
      if (row.isActive) active.add(key);
      create.push({ from: row, code, id: 'split_' + createHash('sha256').update(`${row.id}|${code}`).digest('hex').slice(0, 24) });
    }
    archive.push({ row, reason: 'replaced by one row per species' });
  }
  for (const row of fixtures) archive.push({ row, reason: 'test fixture' });

  const brief = (r) => ({ id: r.id, providerId: r.providerId, title: r.title, mode: r.mode, species: r.species, priceBdt: r.priceBdt, bookings: bookings.get(r.id) ?? 0 });
  const report = {
    applied: APPLY, at: new Date().toISOString(),
    counts: { scanned: rows.length, create: create.length, archive: archive.length, unresolved: unresolved.length },
    create: create.map((c) => ({ id: c.id, from: c.from.id, species: c.code, mode: c.from.mode, priceBdt: c.from.priceBdt })),
    archive: archive.map((a) => ({ ...brief(a.row), reason: a.reason })),
    unresolved: unresolved.map((u) => ({ ...brief(u.row), reason: u.reason })),
    backup: archive.map((a) => a.row),
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n', 'utf8');

  if (APPLY) {
    for (const { id, from, code } of create) {
      const title = from.mode === 'ONLINE_CONSULTATION' && LABEL[code] ? `${LABEL[code]} — অনলাইন পরামর্শ` : from.title;
      await client.query(
        `INSERT INTO "ProviderServiceOffering" (id, kind, "providerId", title, description, mode, "priceBdt", "instantPriceBdt", "durationMinutes",
           species, "bookingModes", "isActive", "adminHidden", "sortOrder", "catalogId", approval, "approvalNote", includes, "createdAt", "updatedAt")
         SELECT $1, kind, "providerId", $2, description, mode, "priceBdt", "instantPriceBdt", "durationMinutes",
           ARRAY[$3]::text[], "bookingModes", "isActive", false, "sortOrder", "catalogId", approval, "approvalNote", includes, now(), now()
         FROM "ProviderServiceOffering" WHERE id = $4 ON CONFLICT (id) DO NOTHING`, [id, title, code, from.id]);
    }
    await client.query(
      `UPDATE "ProviderServiceOffering" SET "isActive" = false, "adminHidden" = true, "archivedAt" = now(), "updatedAt" = now() WHERE id = ANY($1)`,
      [archive.map((a) => a.row.id)]);
    await client.query('COMMIT');
  } else await client.query('ROLLBACK');
  console.log(JSON.stringify({ ...report.counts, applied: APPLY, report: out }, null, 2));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await client.end();
}
