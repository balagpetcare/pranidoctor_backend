/**
 * Import a reviewed rule pack as DRAFT rule versions.
 *   npm run db:import:vaccination-rules -- path/to/pack.json            (dry run)
 *   npm run db:import:vaccination-rules -- path/to/pack.json --apply    (writes DRAFTs)
 * Never activates anything; activation is a reviewed step in the admin panel.
 */
import { readFileSync } from 'node:fs';

import { loadEnvironment } from '../../src/shared/config/load-env.js';

loadEnvironment();

import { createPrismaClient, disconnectPrisma } from '../../src/shared/database/prisma.js';
import { loadConfig } from '../../src/shared/config/index.js';
import { adminImportRulePack } from '../../src/modules/vaccination/rule.service.js';

async function main(): Promise<void> {
  const file = process.argv[2];
  const apply = process.argv.includes('--apply');
  if (!file || file.startsWith('--')) {
    console.error('Usage: db:import:vaccination-rules -- <pack.json> [--apply]');
    process.exit(1);
  }
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  createPrismaClient({ config: loadConfig() });
  try {
    const report = await adminImportRulePack(raw, 'SCRIPT_IMPORT', { dryRun: !apply });
    console.log(JSON.stringify(report, null, 2));
    console.log(apply ? 'Imported as DRAFT.' : 'Dry run only — nothing was written. Re-run with --apply.');
  } finally {
    await disconnectPrisma();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
