/**
 * Initial nationwide (regionKey '') feed prices, Tk per kg AS-FED.
 * Run: npx tsx scripts/knowledge/feed/bd-feed-price-seed.ts
 *
 * Prices are NOT hard-coded in the engine: they are rows in FeedPriceMain and can be changed any time by an admin
 * (PUT /api/admin/feed-engine/prices, or approve a farmer/vendor proposal). Re-running this script never overwrites a
 * price an admin has already changed (only missing rows are created).
 *
 * SOURCED   = reported market price (Dhaka Tribune, late Sept 2026 feed-ingredient report) — confirmedAt = now.
 * ESTIMATE  = no reliable published figure found; a typical local-market guess, stored with an OLD confirmedAt so the
 *             engine's 45-day staleness warning fires until an admin confirms it.
 */
import { loadEnvironment } from '../../../src/shared/config/load-env.js';

loadEnvironment();


type Row = { code: string; price: number; kind: 'SOURCED' | 'ESTIMATE'; note: string };

export const PRICES: Row[] = [
  { code: 'BD_MAIZE_BROKEN', price: 38.8, kind: 'SOURCED', note: 'Maize 13% moisture, late Sept 2026' },
  { code: 'BD_RICE_BRAN', price: 33, kind: 'SOURCED', note: 'De-oiled rice bran (DORB), late Sept 2026' },
  { code: 'BD_MUSTARD_CAKE', price: 39.7, kind: 'SOURCED', note: 'Mustard oil cake, late Sept 2026' },
  { code: 'BD_SOYBEAN_MEAL', price: 66, kind: 'SOURCED', note: 'Soybean meal, late Sept 2026' },
  { code: 'BD_WHEAT_BRAN', price: 38, kind: 'ESTIMATE', note: 'near rice-bran/maize level; confirm locally' },
  { code: 'BD_MOLASSES', price: 25, kind: 'ESTIMATE', note: 'chitagur; very volatile, confirm locally' },
  { code: 'BD_SESAME_CAKE', price: 70, kind: 'ESTIMATE', note: 'confirm locally' },
  { code: 'BD_GROUNDNUT_CAKE', price: 55, kind: 'ESTIMATE', note: 'confirm locally' },
  { code: 'BD_COCONUT_CAKE', price: 45, kind: 'ESTIMATE', note: 'confirm locally' },
  { code: 'BD_FISH_MEAL', price: 90, kind: 'ESTIMATE', note: 'dry-fish meal; protein varies, confirm locally' },
  { code: 'BD_DDGS', price: 38, kind: 'ESTIMATE', note: 'imported DDGS; confirm locally' },
  { code: 'BD_RICE_POLISH', price: 38, kind: 'ESTIMATE', note: 'confirm locally' },
  { code: 'BD_CHICKPEA_HUSK', price: 18, kind: 'ESTIMATE', note: 'confirm locally' },
  { code: 'BD_FEED_ACI_CATTLE', price: 52, kind: 'ESTIMATE', note: 'bagged cattle feed; confirm with local dealer' },
  { code: 'BD_FEED_PROVITA_CATTLE', price: 52, kind: 'ESTIMATE', note: 'bagged cattle feed; confirm with local dealer' },
  { code: 'BD_FEED_LALTEER_CATTLE', price: 50, kind: 'ESTIMATE', note: 'bagged cattle feed; confirm with local dealer' },
  { code: 'BD_FEED_FRESH_CATTLE', price: 52, kind: 'ESTIMATE', note: 'bagged cattle feed; confirm with local dealer' },
  { code: 'BD_FEED_INDEX_CATTLE', price: 52, kind: 'ESTIMATE', note: 'bagged cattle feed; confirm with local dealer' },
  { code: 'BD_WHEAT_GRAIN', price: 40, kind: 'ESTIMATE', note: 'import wheat wholesale ~US$0.32/kg (Tridge 2026) plus local margin; confirm locally' },
  { code: 'BD_BROKEN_RICE', price: 40, kind: 'ESTIMATE', note: 'khud; confirm locally' },
  { code: 'BD_MAIZE_BRAN', price: 32, kind: 'ESTIMATE', note: 'confirm locally' },
  { code: 'BD_WHEAT_STRAW', price: 8, kind: 'ESTIMATE', note: 'as-fed, regional; farmers usually enter their own' },
  { code: 'BD_SORGHUM_GREEN', price: 3.5, kind: 'ESTIMATE', note: 'fresh, mostly own-grown' },
  { code: 'BD_MAIZE_GREEN', price: 4, kind: 'ESTIMATE', note: 'fresh, mostly own-grown/seasonal' },
  { code: 'BD_BERMUDA_GRASS', price: 2, kind: 'ESTIMATE', note: 'field grass; usually own-collected' },
  { code: 'BD_NATIVE_GRASS', price: 2, kind: 'ESTIMATE', note: 'native field grass; usually own-collected' },
  { code: 'BD_RICE_STRAW', price: 8, kind: 'ESTIMATE', note: 'as-fed, seasonal/regional; farmers usually enter their own' },
  { code: 'BD_NAPIER_GRASS', price: 3, kind: 'ESTIMATE', note: 'fresh, mostly own-grown; farmers usually enter their own' },
  { code: 'BD_PARA_GRASS', price: 3, kind: 'ESTIMATE', note: 'fresh, mostly own-grown; farmers usually enter their own' },
  { code: 'BD_MAIZE_SILAGE', price: 6, kind: 'ESTIMATE', note: 'as-fed; confirm locally' },
  { code: 'BD_SUGARCANE_TOPS', price: 2.5, kind: 'ESTIMATE', note: 'seasonal; confirm locally' },
];

const STALE_DAYS = 90;
/** Rows an earlier run of this script created that should not exist (no nationwide price: farmers enter their own). */
const WITHDRAWN = ['BD_WATER_HYACINTH'];

async function initPrisma() {
  const { loadConfig, resetConfigCache } = await import('../../../src/shared/config/config.loader.js');
  const { createLogger } = await import('../../../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../../../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  return { prisma: getPrisma(), disconnectPrisma };
}

async function main(): Promise<void> {
  const { prisma, disconnectPrisma } = await initPrisma();
  try {
    await run(prisma);
  } finally {
    await disconnectPrisma();
  }
}

async function run(prisma: Awaited<ReturnType<typeof initPrisma>>['prisma']): Promise<void> {
  const adminId = process.env.FEED_ADMIN_USER_ID
    ?? (await prisma.user.findFirst({ where: { role: { in: ['SUPER_ADMIN', 'ADMIN'] }, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id;
  if (!adminId) throw new Error('No active ADMIN/SUPER_ADMIN user found. Set FEED_ADMIN_USER_ID.');

  const removed = await prisma.feedPriceMain.deleteMany({ where: { ingredientCode: { in: WITHDRAWN }, regionKey: '' } });
  if (removed.count > 0) console.log(`[feed-price-seed] removed withdrawn price rows: ${removed.count}`);
  let created = 0;
  let kept = 0;
  for (const r of PRICES) {
    const exists = await prisma.feedPriceMain.findUnique({ where: { ingredientCode_regionKey: { ingredientCode: r.code, regionKey: '' } } });
    if (exists) { kept++; continue; }
    const confirmedAt = r.kind === 'SOURCED' ? new Date() : new Date(Date.now() - STALE_DAYS * 86_400_000);
    await prisma.$transaction([
      prisma.feedPriceMain.create({ data: { ingredientCode: r.code, regionKey: '', priceBdtPerKg: r.price, confirmedAt, updatedByUserId: adminId } }),
      prisma.feedPriceAudit.create({ data: { ingredientCode: r.code, regionKey: '', oldPriceBdtPerKg: null, newPriceBdtPerKg: r.price, source: 'ADMIN_DIRECT', changedByUserId: adminId } }),
    ]);
    created++;
    console.log(`[feed-price-seed] ${r.kind.padEnd(8)} ${r.code} = ${r.price} (${r.note})`);
  }
  console.log(`[feed-price-seed] created ${created}, already present (untouched) ${kept}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
