#!/usr/bin/env node
/**
 * Backfill for GROUP-CODE species on offerings — v2.
 *
 * Why: catalog/group codes (`cattle_goat`, `poultry_duck`, `pet`) are NOT bookable
 * catalog species. A client that sends one to `POST /appointments` now receives a hard
 * 422 INVALID_SPECIES instead of a silent drop. These rows are the legacy rows that a
 * per-species offering split (redesign 3.1) must eventually replace.
 *
 * v2 behaviour:
 * - Default (no flag): dry-run — writes a report, touches nothing.
 * - `--apply`: splits ONLY unambiguous rows, i.e. where the doctor's approved fine-grained
 *   species intersect the group codes to exactly ONE species (`intersection size = 1`).
 *   For each such row it creates one approved fine-grained offering (copying price/modes),
 *   hides the legacy row (isActive=false, adminHidden=true) and writes an
 *   OFFERING_SPECIES_SPLIT audit event. Rows whose intersection is empty or multi-species
 *   are left untouched and reported under `needsHumanDecision` — the doctor must pick in
 *   the partner app.
 * - The script is idempotent: a second `--apply` run finds the new fine-grained offering
 *   as a duplicate, skips it and writes the same report with created=0.
 *
 * Usage:
 *   node scripts/db/backfill-group-species.mjs [--out path.json] [--apply]
 */
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

loadDotenv({ path: '.env', override: false });

const APPLY = process.argv.includes('--apply');
const outArg = process.argv.indexOf('--out');
const outPath = outArg >= 0
  ? resolve(process.argv[outArg + 1] ?? '')
  : resolve(`docs/audits/2026-12-28-group-species-backfill-${APPLY ? 'apply' : 'dryrun'}.json`);

const GROUP_CODES = ['cattle_goat', 'poultry_duck', 'pet'];
const PET_SPECIES = [
  'cat', 'dog', 'rabbit', 'bird', 'reptile', 'other_pet',
  'bird_budgerigar', 'bird_cockatiel', 'bird_ringneck', 'bird_alexandrine',
  'bird_blue_gold_macaw', 'bird_scarlet_macaw', 'bird_green_wing_macaw',
  'bird_hyacinth_macaw', 'bird_african_grey', 'bird_peach_lovebird',
  'bird_fischer_lovebird', 'bird_sun_conure', 'bird_green_cheek_conure',
  'bird_sulphur_cockatoo', 'bird_blue_fronted_amazon', 'bird_rainbow_lorikeet',
  'bird_eastern_rosella', 'bird_common_myna', 'bird_hill_myna',
  'bird_rock_pigeon', 'bird_zebra_finch', 'bird_gouldian_finch',
  'bird_society_finch', 'bird_java_sparrow', 'bird_canary',
];
const GROUP_MEMBERS = {
  'cattle_goat': ['cow', 'goat'],
  'poultry_duck': ['hen', 'duck'],
  'pet': PET_SPECIES,
};

/** Mirror of splitSpeciesProposal: fine-grained members ∩ approved species. */
function splitProposal(group, allowed) {
  const members = GROUP_MEMBERS[group] ?? [];
  const set = new Set(allowed);
  return members.filter((s) => set.has(s));
}

if (!process.env['DATABASE_URL']) {
  console.error('FAILED: DATABASE_URL missing');
  process.exitCode = 1;
} else {
  const client = new Client({ connectionString: process.env['DATABASE_URL'] });
  await client.connect();

  const { rows: offeringRows } = await client.query(
    `SELECT o.id, o."kind" AS "kind", o."providerId" AS "providerId", o.mode, o.species,
            o."priceBdt" AS "priceBdt", o."bookingModes" AS "bookingModes", o.title,
            o.description, o."durationMinutes" AS "durationMinutes", o."sortOrder" AS "sortOrder",
            o."catalogId" AS "catalogId", o.approval, o."approvalNote" AS "approvalNote",
            o.includes, o."pendingEdit" AS "pendingEdit", o."pendingEditNote" AS "pendingEditNote",
            d."displayName" AS "doctorDisplayName"
     FROM "ProviderServiceOffering" o
     LEFT JOIN "DoctorProfile" d ON d.id = o."providerId"
     WHERE o.kind = 'DOCTOR' AND o."isActive" = true AND o."adminHidden" = false AND o.approval = 'APPROVED'
     ORDER BY o."providerId", o.id`,
  );

  const { rows: trackRows } = await client.query(
    `SELECT t."doctorProfileId" AS "doctorId", t.kind, t.status, t."petSpecies" AS "petSpecies"
     FROM "DoctorTrack" t WHERE t.status = 'ACTIVE'`,
  );

  // allowedSpecies per doctor, identical to contextFor() in partner-services.service.ts.
  const allowedByDoctor = new Map();
  for (const t of trackRows) {
    const list = allowedByDoctor.get(t.doctorId) ?? [];
    if (t.kind === 'PET') {
      list.push('pet', ...(t.petSpecies ?? []));
    } else if (t.kind === 'CATTLE_GOAT') {
      list.push('cattle_goat');
    } else if (t.kind === 'POULTRY_DUCK') {
      list.push('poultry_duck');
    }
    allowedByDoctor.set(t.doctorId, [...new Set(list)]);
  }

  const groupRows = offeringRows.filter((r) => (r.species ?? []).some((s) => GROUP_CODES.includes(s)));
  const specificRows = offeringRows.filter((r) => !(r.species ?? []).some((s) => GROUP_CODES.includes(s)));

  const plans = [];
  for (const r of groupRows) {
    const allowed = allowedByDoctor.get(r.providerId) ?? [];
    const proposals = [...new Set(
      (r.species ?? []).filter((s) => GROUP_CODES.includes(s)).flatMap((gc) => splitProposal(gc, allowed)),
    )];
    plans.push({
      offeringId: r.id,
      doctorId: r.providerId,
      doctor: r.doctorDisplayName ?? null,
      mode: r.mode,
      title: r.title,
      species: r.species,
      priceBdt: r.priceBdt,
      bookingModes: r.bookingModes ?? [],
      description: r.description ?? null,
      durationMinutes: r.durationMinutes ?? null,
      sortOrder: r.sortOrder ?? 0,
      catalogId: r.catalogId ?? null,
      approvalNote: r.approvalNote ?? null,
      includes: r.includes ?? [],
      pendingEdit: r.pendingEdit ?? null,
      pendingEditNote: r.pendingEditNote ?? null,
      approvedSpecies: allowed,
      proposed: proposals,
      splittableUnambiguous: proposals.length === 1,
    });
  }

  async function hasDuplicate(providerId, mode, code) {
    const { rows } = await client.query(
      `SELECT id FROM "ProviderServiceOffering"
       WHERE "kind" = 'DOCTOR' AND "providerId" = $1 AND mode = $2
         AND "isActive" = true AND $3 = ANY(species)
       LIMIT 1`,
      [providerId, mode, code],
    );
    return rows.length > 0;
  }

  let created = 0;
  let skipped = 0;
  const applied = [];
  const needsHumanDecision = [];

  for (const plan of plans) {
    if (plan.splittableUnambiguous) {
      const code = plan.proposed[0];
      if (await hasDuplicate(plan.doctorId, plan.mode, code)) {
        skipped++;
        continue;
      }
      if (!APPLY) continue;
      const id = randomUUID();
      try {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO "ProviderServiceOffering"
             ("id","kind","providerId","title","description","mode","priceBdt","durationMinutes",
              "species","bookingModes","isActive","adminHidden","sortOrder","catalogId","approval",
              "approvalNote","includes","pendingEdit","pendingEditNote","updatedAt")
           VALUES ($1,'DOCTOR',$2,$3,$4,$5,$6,$7,$8,$9,true,false,$10,$11,$12,$13,$14,$15,$16,now())`,
          [id, plan.doctorId, plan.title, plan.description, plan.mode, plan.priceBdt,
            plan.durationMinutes, [code], plan.bookingModes, plan.sortOrder,
            plan.catalogId, 'APPROVED', plan.approvalNote, plan.includes,
            plan.pendingEdit ?? null, plan.pendingEditNote ?? null],
        );
        await client.query(
          `UPDATE "ProviderServiceOffering" SET "isActive" = false, "adminHidden" = true WHERE id = $1`,
          [plan.offeringId],
        );
        await client.query(
          `INSERT INTO "AdminAuditEvent"
             ("id","actorUserId","actorRole","action","targetType","targetId","reason","beforeJson","afterJson")
           VALUES ($4,'backfill','SYSTEM','OFFERING_SPECIES_SPLIT','provider_service_offering',$1,
                   'Group-code offering split by backfill script', $2::jsonb, $3::jsonb)`,
          [plan.offeringId, JSON.stringify({ species: plan.species }), JSON.stringify({ species: [code] }), randomUUID()],
        );
        await client.query('COMMIT');
        created++;
        applied.push({ ...plan, createdOfferingId: id });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      }
    } else {
      needsHumanDecision.push(plan);
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    database: process.env['DATABASE_URL']?.replace(/\/\/[^@]+@/, '//***@'),
    mode: APPLY ? 'apply' : 'dry-run',
    note: APPLY
      ? 'Applied splits for unambiguous (intersection size = 1) group-code offerings. Multi-species rows are left for the doctor to pick in the partner app.'
      : 'dry-run only; no rows were modified. Run with --apply to perform unambiguous splits.',
    groupCodes: GROUP_CODES,
    counts: {
      activeApprovedOfferings: offeringRows.length,
      withGroupCodeSpecies: groupRows.length,
      withOnlySpecificSpecies: specificRows.length,
      splittableUnambiguous: plans.filter((p) => p.splittableUnambiguous).length,
      created,
      skipped,
      needsHumanDecision: needsHumanDecision.length,
    },
    applied,
    needsHumanDecision,
    groupCodeOfferings: plans.map((p) => ({
      offeringId: p.offeringId,
      doctorId: p.doctorId,
      doctor: p.doctor,
      mode: p.mode,
      title: p.title,
      species: p.species,
      priceBdt: p.priceBdt,
      bookingModes: p.bookingModes,
      proposed: p.proposed,
      splittableUnambiguous: p.splittableUnambiguous,
    })),
  };

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`Wrote ${report.mode} report to ${outPath}`);
  console.log(`active approved offerings: ${report.counts.activeApprovedOfferings}`);
  console.log(`with group-code species:   ${report.counts.withGroupCodeSpecies}`);
  console.log(`splittable unambiguous:     ${report.counts.splittableUnambiguous}`);
  console.log(`created:                    ${report.counts.created}`);
  console.log(`skipped (duplicate):        ${report.counts.skipped}`);
  console.log(`needs human decision:       ${report.counts.needsHumanDecision}`);
  await client.end();
}
