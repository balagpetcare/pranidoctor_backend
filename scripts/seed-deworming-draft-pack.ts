/**
 * Seeds the DRAFT deworming targets + rule versions from prisma/seed-data/deworming-draft-pack.json.
 *
 * Safe by default: dry-run (no writes). Nothing becomes ACTIVE; every rule is a DRAFT version that the
 * clinical team must review/approve in the admin panel (ডেডিকেটেড ইঞ্জিন → কৃমিনাশক).
 * Groups come from the vaccination catalog — run seed-vaccine-draft-pack.ts --apply first.
 *
 *   npx tsx scripts/seed-deworming-draft-pack.ts            # dry-run
 *   npx tsx scripts/seed-deworming-draft-pack.ts --apply    # write (ঐচ্ছিক: --actor <userId>)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const actorIdx = args.indexOf('--actor');
  let actor = actorIdx >= 0 ? args[actorIdx + 1] : undefined;
  const pack = JSON.parse(readFileSync(resolve(process.cwd(), 'prisma/seed-data/deworming-draft-pack.json'), 'utf8')) as unknown;

  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const { adminImportRulePack } = await import('../src/modules/deworming/rule.service.js');
  const prisma = getPrisma();

  try {
    if (!actor || actor.startsWith('--')) {
      const admin = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true } });
      if (!admin) throw new Error('কোনো SUPER_ADMIN পাওয়া যায়নি; --actor <userId> দিন');
      actor = admin.id;
      console.log(`লেখক: ${admin.email} (প্রথম SUPER_ADMIN)`);
    }
    const report = await adminImportRulePack(pack, actor, { dryRun: !apply });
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
