/**
 * Applies the DRAFT ingredient profiles (missing nutrition + per-purpose limits for all 40 catalogue feeds).
 *
 *   npx tsx scripts/knowledge/feed/feed-ingredient-complete.ts            # dry run: shows what would change
 *   npx tsx scripts/knowledge/feed/feed-ingredient-complete.ts --apply    # writes (audited, one entry per feed)
 *
 * An admin's earlier edit always wins: limits / note / composition that already exist on a feed are left untouched.
 */
import { loadEnvironment } from '../../../src/shared/config/load-env.js';

loadEnvironment();

import {
  buildDraftProfile,
  DRAFT_INGREDIENT_PROFILES,
  DRAFT_PROFILE_ACTOR,
  DRAFT_PROFILE_REASON,
} from '../../../src/modules/feed-formulation/core/ingredient-profiles-draft.js';

async function main(): Promise<void> {
  const { loadConfig, resetConfigCache } = await import('../../../src/shared/config/config.loader.js');
  const { createLogger } = await import('../../../src/shared/logger/logger.js');
  const { createPrismaClient, disconnectPrisma } = await import('../../../src/shared/database/prisma.js');
  const { getIngredientConfig, saveIngredientProfile } = await import('../../../src/modules/feed-formulation/service/feed-store.prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const apply = process.argv.includes('--apply');
  const cfg = await getIngredientConfig();
  let changed = 0;
  let failed = 0;
  for (const d of DRAFT_INGREDIENT_PROFILES) {
    const existing = cfg.items[d.code];
    const next = buildDraftProfile(d, existing);
    const same = JSON.stringify({ ...existing, updatedAt: undefined, updatedBy: undefined }) === JSON.stringify({ ...next, updatedAt: undefined, updatedBy: undefined });
    if (same) {
      console.log(`= ${d.code}: আগেই আছে`);
      continue;
    }
    if (!apply) {
      console.log(`+ ${d.code}: সীমা${next.composition && !existing?.composition ? ' + পুষ্টিমান' : ''} যোগ হবে`);
      changed++;
      continue;
    }
    const r = await saveIngredientProfile(DRAFT_PROFILE_ACTOR, next, DRAFT_PROFILE_REASON, 'update');
    if (r.ok) {
      console.log(`✓ ${d.code}`);
      changed++;
    } else {
      console.error(`✗ ${d.code}: ${r.message ?? JSON.stringify(r)}`);
      failed++;
    }
  }
  await disconnectPrisma();
  console.log(`\n${apply ? 'প্রয়োগ হয়েছে' : 'ড্রাই-রান'}: ${changed}টি, ব্যর্থ: ${failed}টি${apply ? '' : ' — সত্যিই লিখতে --apply দিন'}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
