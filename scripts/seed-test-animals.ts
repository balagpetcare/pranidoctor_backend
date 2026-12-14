/**
 * TEST DATA: adds a mixed herd to ONE farmer account so the ration / nutrition / care-plan screens can be checked together.
 * 5 bulls, 4 dairy cows, 3 calves, 3 heifers - each with breed, age, sex and a known weight (so the weight gate passes).
 *
 *   npx tsx scripts/seed-test-animals.ts                       # dry run (shows what would be added, and for whom)
 *   npx tsx scripts/seed-test-animals.ts --apply               # adds them to the owner of the newest animal
 *   npx tsx scripts/seed-test-animals.ts --apply --owner <customerProfileId>
 *   npx tsx scripts/seed-test-animals.ts --remove [--owner <id>]   # deletes the test animals again (tag starts with TEST-)
 *
 * Re-running is safe: a tag that already exists for the owner is skipped. Use a TEST database only.
 */
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

type Row = { tag: string; name: string; sex: 'MALE' | 'FEMALE'; ageMonths: number; weightKg: number; breed: string; group: string };

const HERD: Row[] = [
  // bulls (fattening)
  { tag: 'TEST-B1', name: 'টেস্ট ষাঁড় ১', sex: 'MALE', ageMonths: 30, weightKg: 380, breed: 'LOCAL', group: 'ষাঁড়' },
  { tag: 'TEST-B2', name: 'টেস্ট ষাঁড় ২', sex: 'MALE', ageMonths: 36, weightKg: 420, breed: 'SAHIWAL_CROSS', group: 'ষাঁড়' },
  { tag: 'TEST-B3', name: 'টেস্ট ষাঁড় ৩', sex: 'MALE', ageMonths: 24, weightKg: 320, breed: 'RED_CHITTAGONG', group: 'ষাঁড়' },
  { tag: 'TEST-B4', name: 'টেস্ট ষাঁড় ৪', sex: 'MALE', ageMonths: 28, weightKg: 350, breed: 'LOCAL', group: 'ষাঁড়' },
  { tag: 'TEST-B5', name: 'টেস্ট ষাঁড় ৫', sex: 'MALE', ageMonths: 20, weightKg: 280, breed: 'CROSSBRED', group: 'ষাঁড়' },
  // dairy cows
  { tag: 'TEST-D1', name: 'টেস্ট দুধেল ১', sex: 'FEMALE', ageMonths: 60, weightKg: 400, breed: 'HOLSTEIN_CROSS', group: 'দুধেল গাভী' },
  { tag: 'TEST-D2', name: 'টেস্ট দুধেল ২', sex: 'FEMALE', ageMonths: 54, weightKg: 380, breed: 'JERSEY_CROSS', group: 'দুধেল গাভী' },
  { tag: 'TEST-D3', name: 'টেস্ট দুধেল ৩', sex: 'FEMALE', ageMonths: 72, weightKg: 420, breed: 'HOLSTEIN_CROSS', group: 'দুধেল গাভী' },
  { tag: 'TEST-D4', name: 'টেস্ট দুধেল ৪', sex: 'FEMALE', ageMonths: 48, weightKg: 350, breed: 'SAHIWAL_CROSS', group: 'দুধেল গাভী' },
  // calves
  { tag: 'TEST-C1', name: 'টেস্ট বাছুর ১', sex: 'MALE', ageMonths: 5, weightKg: 100, breed: 'LOCAL', group: 'বাছুর' },
  { tag: 'TEST-C2', name: 'টেস্ট বাছুর ২', sex: 'FEMALE', ageMonths: 4, weightKg: 85, breed: 'HOLSTEIN_CROSS', group: 'বাছুর' },
  { tag: 'TEST-C3', name: 'টেস্ট বাছুর ৩', sex: 'MALE', ageMonths: 7, weightKg: 130, breed: 'JERSEY_CROSS', group: 'বাছুর' },
  // heifers
  { tag: 'TEST-H1', name: 'টেস্ট বকনা ১', sex: 'FEMALE', ageMonths: 14, weightKg: 210, breed: 'HOLSTEIN_CROSS', group: 'বকনা' },
  { tag: 'TEST-H2', name: 'টেস্ট বকনা ২', sex: 'FEMALE', ageMonths: 18, weightKg: 250, breed: 'SAHIWAL_CROSS', group: 'বকনা' },
  { tag: 'TEST-H3', name: 'টেস্ট বকনা ৩', sex: 'FEMALE', ageMonths: 22, weightKg: 290, breed: 'LOCAL', group: 'বকনা' },
];

const dobFromAge = (months: number): Date => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
};

async function main() {
  const apply = process.argv.includes('--apply');
  const remove = process.argv.includes('--remove');
  const oi = process.argv.indexOf('--owner');
  const ownerArg = oi >= 0 ? process.argv[oi + 1] : undefined;

  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();

  try {
    let ownerId = ownerArg;
    if (!ownerId) {
      const last = await prisma.animal.findFirst({ where: { deletedAt: null, NOT: { tagNumber: { startsWith: 'TEST-' } } }, orderBy: { createdAt: 'desc' }, select: { ownerId: true } });
      ownerId = last?.ownerId;
    }
    if (!ownerId) throw new Error('কোনো মালিক পাওয়া যায়নি। --owner <customerProfileId> দিন।');
    const owner = await prisma.customerProfile.findUnique({ where: { id: ownerId }, select: { id: true, displayName: true } });
    if (!owner) throw new Error(`customerProfile ${ownerId} পাওয়া যায়নি`);
    console.log(`মালিক: ${owner.displayName} (${owner.id})`);

    if (remove) {
      const r = await prisma.animal.deleteMany({ where: { ownerId, tagNumber: { startsWith: 'TEST-' } } });
      console.log(`মোছা হয়েছে: ${r.count}টি টেস্ট প্রাণী`);
      return;
    }

    const species = await prisma.animalSpecies.findUnique({ where: { code: 'COW' }, select: { id: true } });
    if (!species) throw new Error('COW প্রজাতি নেই — আগে npm run db:seed:animal-catalog চালান।');
    const breeds = await prisma.animalBreed.findMany({ where: { speciesId: species.id }, select: { id: true, code: true } });
    const breedId = (code: string) => breeds.find((b) => b.code === code)?.id ?? null;

    let added = 0;
    let skipped = 0;
    for (const r of HERD) {
      const exists = await prisma.animal.findFirst({ where: { ownerId, tagNumber: r.tag }, select: { id: true } });
      if (exists) {
        skipped += 1;
        console.log(`  আছে, বাদ: ${r.tag} ${r.name}`);
        continue;
      }
      console.log(`  ${apply ? 'যোগ' : 'যোগ হবে'}: ${r.tag} ${r.group} · ${r.name} · ${r.ageMonths} মাস · ${r.weightKg} কেজি · ${r.breed}`);
      if (!apply) continue;
      await prisma.animal.create({
        data: {
          ownerId,
          kind: 'LARGE',
          speciesId: species.id,
          breedId: breedId(r.breed),
          name: r.name,
          sex: r.sex,
          dateOfBirth: dobFromAge(r.ageMonths),
          dobIsApproximate: true,
          tagNumber: r.tag,
          notes: `টেস্ট ডেটা (${r.group}) — পরীক্ষার পর মুছে ফেলুন`,
          status: 'ACTIVE',
          measurements: { create: { source: 'KNOWN', weightKg: r.weightKg, note: 'টেস্ট ডেটা', measuredAt: new Date() } },
        },
      });
      added += 1;
    }
    console.log(apply ? `শেষ: যোগ ${added}, আগে থেকেই ছিল ${skipped}` : `ড্রাই-রান: ${HERD.length - skipped}টি যোগ হবে। সত্যিই যোগ করতে --apply দিন।`);
  } finally {
    await disconnectPrisma();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
