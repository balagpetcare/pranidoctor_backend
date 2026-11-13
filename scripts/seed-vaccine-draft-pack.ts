/**
 * Seeds the DRAFT vaccination catalog + rule versions from prisma/seed-data/vaccine-draft-pack.json.
 *
 * Safe by default: dry-run (no writes). Nothing becomes ACTIVE; rules are DRAFT versions that the
 * clinical team must review/approve in the admin panel.
 *
 *   npx tsx scripts/seed-vaccine-draft-pack.ts                                  # dry-run (লেখক = প্রথম SUPER_ADMIN)
 *   npx tsx scripts/seed-vaccine-draft-pack.ts --apply                          # write (ঐচ্ছিক: --actor <userId>)
 *
 * Existing groups/diseases are REUSED (matched by code, else by Bangla/English name) so the groups
 * you already created in the admin panel are not duplicated.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

type PackGroup = { code: string; speciesCode: string; unit: 'ANIMAL' | 'FLOCK'; nameBn: string; nameEn: string };
type PackDisease = { code: string; nameBn: string; nameEn: string };
type Pack = {
  catalog: { groups: PackGroup[]; diseases: PackDisease[]; links: Array<{ groupCode: string; diseaseCode: string }> };
  rules: Array<Record<string, unknown> & { ruleCode: string; diseaseCode: string; groupCodes: string[] }>;
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const actorIdx = args.indexOf('--actor');
  let actor = actorIdx >= 0 ? args[actorIdx + 1] : undefined;
  const pack = JSON.parse(readFileSync(resolve(process.cwd(), 'prisma/seed-data/vaccine-draft-pack.json'), 'utf8')) as Pack;

  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const { adminCreateGroup, adminCreateDisease, adminLinkDisease } = await import('../src/modules/vaccination/catalog.service.js');
  const { adminImportRulePack } = await import('../src/modules/vaccination/rule.service.js');
  const prisma = getPrisma();

  try {
    if (!actor || actor.startsWith('--')) {
      const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true } });
      if (!admin) throw new Error('কোনো SUPER_ADMIN পাওয়া যায়নি; --actor <userId> দিন');
      actor = admin.id;
      console.log(`লেখক: ${admin.email} (প্রথম SUPER_ADMIN)`);
    }
    const groups = await prisma.vaccinationGroup.findMany({ select: { code: true, speciesCode: true, nameBn: true, nameEn: true } });
    const diseases = await prisma.vaccineDisease.findMany({ select: { code: true, nameBn: true, nameEn: true } });

    const groupMap = new Map<string, string>(); // pack code -> db code
    for (const g of pack.catalog.groups) {
      const hit =
        groups.find((x) => x.code === g.code) ??
        groups.find((x) => x.speciesCode === g.speciesCode && (norm(x.nameEn) === norm(g.nameEn) || norm(x.nameBn) === norm(g.nameBn)));
      if (hit) {
        groupMap.set(g.code, hit.code);
        console.log(`গ্রুপ আছে → ${g.code} = ${hit.code}`);
      } else {
        console.log(`গ্রুপ নতুন → ${g.code}`);
        groupMap.set(g.code, g.code);
        if (apply) {
          const r = await adminCreateGroup({ code: g.code, speciesCode: g.speciesCode, unit: g.unit, nameBn: g.nameBn, nameEn: g.nameEn });
          if (!r.ok) throw new Error(`গ্রুপ ${g.code}: ${r.message}`);
        }
      }
    }

    const diseaseMap = new Map<string, string>();
    for (const d of pack.catalog.diseases) {
      const hit = diseases.find((x) => x.code === d.code) ?? diseases.find((x) => norm(x.nameEn) === norm(d.nameEn) || norm(x.nameBn) === norm(d.nameBn));
      if (hit) {
        diseaseMap.set(d.code, hit.code);
        console.log(`রোগ আছে → ${d.code} = ${hit.code}`);
      } else {
        console.log(`রোগ নতুন → ${d.code}`);
        diseaseMap.set(d.code, d.code);
        if (apply) {
          const r = await adminCreateDisease({ code: d.code, nameBn: d.nameBn, nameEn: d.nameEn });
          if (!r.ok) throw new Error(`রোগ ${d.code}: ${r.message}`);
        }
      }
    }

    if (apply) {
      for (const l of pack.catalog.links) {
        const r = await adminLinkDisease(groupMap.get(l.groupCode)!, diseaseMap.get(l.diseaseCode)!);
        if (!r.ok) throw new Error(`লিংক ${l.groupCode}/${l.diseaseCode}: ${r.message}`);
      }
    } else {
      console.log(`লিংক (dry-run): ${pack.catalog.links.length}টি`);
    }

    const rules = pack.rules.map((r) => ({
      ...r,
      diseaseCode: diseaseMap.get(r.diseaseCode) ?? r.diseaseCode,
      groupCodes: r.groupCodes.map((c) => groupMap.get(c) ?? c),
    }));
    // In dry-run, new catalog rows do not exist yet, so the importer can only validate structure.
    const report = await adminImportRulePack(rules, actor, { dryRun: !apply });
    console.log(JSON.stringify(report, null, 2));
    console.log(apply ? 'সম্পন্ন: সব রুল DRAFT হিসেবে বসেছে।' : 'dry-run শেষ — কিছু লেখা হয়নি। লিখতে --apply দিন।');
  } finally {
    await disconnectPrisma();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
