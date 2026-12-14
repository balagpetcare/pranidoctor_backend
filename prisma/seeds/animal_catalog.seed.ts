/**
 * Animal catalog seed (species + breeds, Bangla + English labels).
 * Data lives in prisma/seed-data/animal-catalog.json — edit that file, then run:
 *   npm run db:seed:animal-catalog
 *
 * Create-if-missing: re-running adds new species/breeds only. It never overwrites a row an admin
 * has already renamed, reordered or deactivated. Flock-reared birds are intentionally not here.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadEnvironment } from '../../src/shared/config/load-env.js';

loadEnvironment();

import { disconnectPrisma, prisma } from '../../src/lib/prisma.js';

type AngleCode = 'LEFT' | 'RIGHT' | 'FRONT' | 'REAR' | 'TOP' | 'BOTTOM' | 'OTHER';
type BreedRow = { code: string; labelBn: string; labelEn: string };
type SpeciesRow = {
  code: string;
  kind: 'LARGE' | 'PET';
  labelBn: string;
  labelEn: string;
  requiredAngles: AngleCode[];
  minPhotos: number;
  farmTypeCodes: string[];
  sortOrder: number;
  breeds: BreedRow[];
};
type SeedFile = { species: SpeciesRow[] };

export async function seedAnimalCatalog(): Promise<{ species: number; breeds: number }> {
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'seed-data', 'animal-catalog.json');
  const data = JSON.parse(readFileSync(file, 'utf8')) as SeedFile;
  let species = 0;
  let breeds = 0;

  for (const s of data.species) {
    let row = await prisma.animalSpecies.findUnique({ where: { code: s.code }, select: { id: true } });
    if (!row) {
      row = await prisma.animalSpecies.create({
        data: {
          code: s.code,
          kind: s.kind,
          labelBn: s.labelBn,
          labelEn: s.labelEn,
          requiredAngles: s.requiredAngles,
          minPhotos: s.minPhotos,
          farmTypeCodes: s.farmTypeCodes,
          sortOrder: s.sortOrder,
        },
        select: { id: true },
      });
      species += 1;
    }

    let order = 0;
    for (const b of s.breeds) {
      order += 10;
      const exists = await prisma.animalBreed.findUnique({
        where: { speciesId_code: { speciesId: row.id, code: b.code } },
        select: { id: true },
      });
      if (exists) continue;
      await prisma.animalBreed.create({
        data: { speciesId: row.id, code: b.code, labelBn: b.labelBn, labelEn: b.labelEn, sortOrder: order },
      });
      breeds += 1;
    }
  }
  return { species, breeds };
}

async function main(): Promise<void> {
  const r = await seedAnimalCatalog();
  console.log(`[seed] Animal catalog: species added=${r.species}, breeds added=${r.breeds}`);
}

// Run directly (`npm run db:seed:animal-catalog`); stay silent when imported by prisma/seed.ts.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => disconnectPrisma());
}
