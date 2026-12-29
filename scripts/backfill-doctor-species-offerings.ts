/**
 * Dry-run first: lists doctors who advertise an online-consultation fee on their profile but have
 * no active, approved, visible ONLINE_CONSULTATION offering, i.e. doctors who can no longer be
 * booked because per-animal offerings are the only fee source.
 *
 *   npx tsx scripts/backfill-doctor-species-offerings.ts            # report only (default)
 *   npx tsx scripts/backfill-doctor-species-offerings.ts --apply    # create DRAFT offerings
 *
 * --apply creates one offering per animal in the doctor's speciesFocus that matches the animal
 * catalogue, at the doctor's profile online fee, as inactive and PENDING. Nothing goes live: the
 * doctor reviews and activates it in the partner app and an admin approves it. Doctors with no
 * recognisable animal are only reported. It never edits or deletes existing offerings.
 * Run against a test database first; this script has not been run by its author.
 */
import { config } from 'dotenv';
config();
import { prisma } from '../src/lib/prisma.js';

const apply = process.argv.includes('--apply');

const main = async () => {
  const animals = await prisma.doctorDiscoveryAnimal.findMany({ where: { isActive: true } });
  const byKey = new Map<string, { bookingSpecies: string; labelBn: string }>();
  for (const a of animals) {
    byKey.set(a.code.toLowerCase(), a);
    byKey.set(a.bookingSpecies.toLowerCase(), a);
  }

  const doctors = await prisma.doctorProfile.findMany({
    where: { acceptsOnlineConsultation: true, onlineFeeBdt: { gt: 0 } },
    select: { id: true, displayName: true, onlineFeeBdt: true, speciesFocus: true },
  });

  let missing = 0;
  let drafts = 0;
  for (const doctor of doctors) {
    const live = await prisma.providerServiceOffering.count({
      where: {
        kind: 'DOCTOR',
        providerId: doctor.id,
        mode: 'ONLINE_CONSULTATION',
        isActive: true,
        adminHidden: false,
        approval: 'APPROVED',
        priceBdt: { gt: 0 },
      },
    });
    if (live > 0) continue;
    missing += 1;

    const matched = new Map<string, { bookingSpecies: string; labelBn: string }>();
    for (const tag of doctor.speciesFocus ?? []) {
      const hit = byKey.get(String(tag).toLowerCase());
      if (hit) matched.set(hit.bookingSpecies, hit);
    }
    const label = `${doctor.displayName ?? '(no name)'} [${doctor.id}] fee ${doctor.onlineFeeBdt}`;
    if (matched.size === 0) {
      console.log(`NEEDS MANUAL SETUP  ${label}: no animal in speciesFocus matches the catalogue`);
      continue;
    }
    for (const animal of matched.values()) {
      console.log(`${apply ? 'CREATE DRAFT' : 'WOULD CREATE'}  ${label}: ${animal.bookingSpecies}`);
      if (!apply) continue;
      const exists = await prisma.providerServiceOffering.count({
        where: { kind: 'DOCTOR', providerId: doctor.id, mode: 'ONLINE_CONSULTATION', species: { has: animal.bookingSpecies } },
      });
      if (exists > 0) continue;
      await prisma.providerServiceOffering.create({
        data: {
          kind: 'DOCTOR',
          providerId: doctor.id,
          title: `অনলাইন পরামর্শ (${animal.labelBn})`,
          mode: 'ONLINE_CONSULTATION',
          priceBdt: doctor.onlineFeeBdt!,
          species: [animal.bookingSpecies],
          bookingModes: [],
          isActive: false,
          approval: 'PENDING',
        },
      });
      drafts += 1;
    }
  }
  console.log(`\nDoctors with an online fee but no live offering: ${missing} of ${doctors.length}.`);
  console.log(apply ? `Draft offerings created: ${drafts}.` : 'Dry run: nothing was written. Re-run with --apply to create drafts.');
};

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
