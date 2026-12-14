import {
  animalName,
  dateOfBirthFromAgeYears,
  hashSeed,
  pick,
  stableId,
  type SeedResult,
  type SeedTx,
  type UserSeedContext,
} from "./faker.js";

/** Dev data registers pets only: large animals must belong to a matching farm, which this seed does not create. */
const ANIMAL_MIX: { code: string; nameKey: string }[] = [
  { code: "DOG", nameKey: "DOG" },
  { code: "CAT", nameKey: "CAT" },
  { code: "RABBIT", nameKey: "OTHER" },
];

const HEALTH_NOTES = [
  "নিয়মিত টিকা সম্পন্ন; সাম্প্রতিক চেকআপে সুস্থ।",
  "হালকা জ্বরের ইতিহাস; পর্যবেক্ষণে আছে।",
  "দুধ উৎপাদন স্বাভাবিক; খাদ্য গ্রহণ ভালো।",
  "পোকামাকড় নিয়ন্ত্রণে; গ্রাসিং স্বাভাবিক।",
  "গর্ভাবস্থায়; পুষ্টি সম্পূরক চলছে।",
];

function createRng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export async function seedAnimalsForUser(
  tx: SeedTx,
  ctx: UserSeedContext,
): Promise<SeedResult> {
  let created = 0;
  let skipped = 0;

  const species = await tx.animalSpecies.findMany({
    where: { code: { in: ANIMAL_MIX.map((m) => m.code) } },
    select: { id: true, code: true },
  });
  const speciesId = new Map(species.map((s) => [s.code, s.id]));

  for (let i = 1; i <= ctx.counts.animals; i++) {
    const id = stableId(ctx.idPrefix, "animal", i);
    if (await tx.animal.findUnique({ where: { id }, select: { id: true } })) {
      skipped++;
      ctx.animalIds.push(id);
      continue;
    }

    const rng = createRng(hashSeed(ctx.userId, "animal", String(i)));
    const mix = pick(rng, ANIMAL_MIX);
    const ageYears = 1 + Math.floor(rng() * 12);
    const sid = speciesId.get(mix.code);
    if (!sid) throw new Error(`Animal catalog is not seeded (missing species ${mix.code}). Run npm run db:seed:animal-catalog first.`);

    if (ctx.dryRun) {
      created++;
      ctx.animalIds.push(id);
      continue;
    }

    await tx.animal.create({
      data: {
        id,
        ownerId: ctx.customerProfileId,
        kind: "PET",
        speciesId: sid,
        name: animalName(rng, mix.nameKey),
        sex: pick(rng, ["MALE", "FEMALE", "UNKNOWN"] as const),
        dateOfBirth: dateOfBirthFromAgeYears(rng, ageYears),
        dobIsApproximate: true,
        notes: pick(rng, HEALTH_NOTES),
        status: rng() > 0.1 ? "ACTIVE" : "ARCHIVED",
      },
    });
    ctx.animalIds.push(id);
    created++;
  }

  return { created, skipped };
}

export async function clearAnimalsForUser(tx: SeedTx, idPrefix: string): Promise<number> {
  const result = await tx.animal.deleteMany({
    where: { id: { startsWith: `${idPrefix}-animal-` } },
  });
  return result.count;
}
