/**
 * Vaccination catalog seed (groups + disease names + candidate links). Names only — no schedules.
 * Data lives in prisma/seed-data/vaccination-catalog.json — edit that file, then run:
 *   npm run db:seed:vaccination-catalog
 *
 * Create-if-missing: re-running adds new codes only. It never overwrites rows an admin has
 * reviewed, renamed, published, archived or changed.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnvironment } from '../../src/shared/config/load-env.js';

loadEnvironment();

import { disconnectPrisma, prisma } from '../../src/lib/prisma.js';

type GroupRow = {
  code: string;
  speciesCode: string;
  unit: 'ANIMAL' | 'FLOCK';
  nameBn: string;
  nameEn: string;
  descriptionBn?: string;
  farmTypeCode?: string;
  sortOrder: number;
};
type DiseaseRow = { code: string; nameBn: string; nameEn: string; aliases?: string[]; notesBn?: string; sortOrder: number };
type SeedFile = { groups: GroupRow[]; diseases: DiseaseRow[]; groupDiseases: Record<string, string[] | string> };

async function main(): Promise<void> {
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'seed-data', 'vaccination-catalog.json');
  const data = JSON.parse(readFileSync(file, 'utf8')) as SeedFile;
  const now = new Date();
  let groups = 0;
  let diseases = 0;
  let links = 0;

  for (const g of data.groups) {
    const exists = await prisma.vaccinationGroup.findUnique({ where: { code: g.code }, select: { id: true } });
    if (exists) continue;
    // Groups are structural names decided by the owner → published. Diseases/links stay DRAFT for review.
    await prisma.vaccinationGroup.create({
      data: {
        code: g.code,
        speciesCode: g.speciesCode,
        unit: g.unit,
        nameBn: g.nameBn,
        nameEn: g.nameEn,
        descriptionBn: g.descriptionBn ?? null,
        farmTypeCode: g.farmTypeCode ?? null,
        sortOrder: g.sortOrder,
        status: 'PUBLISHED',
        publishedAt: now,
      },
    });
    groups += 1;
  }

  for (const d of data.diseases) {
    const exists = await prisma.vaccineDisease.findUnique({ where: { code: d.code }, select: { id: true } });
    if (exists) continue;
    await prisma.vaccineDisease.create({
      data: { code: d.code, nameBn: d.nameBn, nameEn: d.nameEn, aliases: d.aliases ?? [], notesBn: d.notesBn ?? null, sortOrder: d.sortOrder, status: 'DRAFT' },
    });
    diseases += 1;
  }

  for (const [groupCode, list] of Object.entries(data.groupDiseases)) {
    if (!Array.isArray(list)) continue; // "_note"
    const group = await prisma.vaccinationGroup.findUnique({ where: { code: groupCode }, select: { id: true } });
    if (!group) continue;
    let order = 10;
    for (const diseaseCode of list) {
      const disease = await prisma.vaccineDisease.findUnique({ where: { code: diseaseCode }, select: { id: true } });
      order += 10;
      if (!disease) continue;
      const link = await prisma.vaccinationGroupDisease.findUnique({
        where: { groupId_diseaseId: { groupId: group.id, diseaseId: disease.id } },
        select: { id: true },
      });
      if (link) continue;
      await prisma.vaccinationGroupDisease.create({ data: { groupId: group.id, diseaseId: disease.id, sortOrder: order, status: 'DRAFT' } });
      links += 1;
    }
  }

  console.log(`vaccination catalog seed: +${groups} groups, +${diseases} diseases, +${links} links (draft items need review)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
