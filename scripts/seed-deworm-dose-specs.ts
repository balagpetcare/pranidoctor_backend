/**
 * Fills the structured dose (DewormProduct.doseSpec) from prisma/seed-data/deworm-dose-specs.json (label values already in the enrichment file).
 *   npx tsx scripts/seed-deworm-dose-specs.ts                      # dry run
 *   npx tsx scripts/seed-deworm-dose-specs.ts --apply              # writes UNVERIFIED products that are not under review
 *   npx tsx scripts/seed-deworm-dose-specs.ts --apply --include-verified   # TEST DB only: also VERIFIED ones (their review hash will no longer match)
 * Never overwrites an existing doseSpec. Appends a dated line to sourceNote. The reviewer still checks it against the label photo.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

async function main() {
  const apply = process.argv.includes('--apply');
  const incV = process.argv.includes('--include-verified');
  const data = JSON.parse(readFileSync(resolve(process.cwd(), 'prisma/seed-data/deworm-dose-specs.json'), 'utf8')) as { rows: Array<{ code: string; entries: unknown[]; source: string }> };
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  const { coerceDoseEntries } = await import('../src/modules/deworming/deworm.dose.rules.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const prisma = getPrisma();
  try {
    const today = new Date().toISOString().slice(0, 10);
    let done = 0;
    for (const r of data.rows) {
      const p = await prisma.dewormProduct.findUnique({ where: { code: r.code }, select: { id: true, doseSpec: true, verification: true, submittedAt: true, sourceNote: true } });
      if (!p) { console.log(`! no product ${r.code}`); continue; }
      if (coerceDoseEntries(r.entries).length === 0) { console.log(`! INVALID entries in seed for ${r.code}`); continue; }
      if (p.doseSpec) { console.log(`- ${r.code}: already has a dose spec`); continue; }
      if (p.verification === 'VERIFIED' && !incV) { console.log(`- ${r.code}: VERIFIED (use --include-verified on a test DB)`); continue; }
      if (p.submittedAt && !incV) { console.log(`- ${r.code}: under review`); continue; }
      console.log(`${apply ? '+' : '·'} ${r.code}: ${r.entries.length} dose rows`);
      if (apply) {
        const note = `${today}: structured dose from ${r.source} — reviewer must confirm against the label photo.`;
        await prisma.dewormProduct.update({ where: { id: p.id }, data: { doseSpec: JSON.parse(JSON.stringify(r.entries)) as never, sourceNote: p.sourceNote ? `${p.sourceNote}\n${note}` : note } });
      }
      done += 1;
    }
    console.log(apply ? `\nDone: ${done} products updated.` : `\nDry run: ${done} would be updated. Add --apply to write.`);
  } finally {
    await disconnectPrisma();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
