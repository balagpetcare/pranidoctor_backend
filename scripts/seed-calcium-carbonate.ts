/**
 * Adds the feed ingredient "Calcium Carbonate (Feed Grade)" (MIN-CAL-CARB) next to the existing DCP — it never replaces it.
 *
 *   npx tsx scripts/seed-calcium-carbonate.ts            # dry-run: shows what would be created
 *   npx tsx scripts/seed-calcium-carbonate.ts --apply    # creates it (audited; refuses a duplicate)
 *   npx tsx scripts/seed-calcium-carbonate.ts --apply --price 45   # also lists it in "পণ্য তালিকা" (selling price, BDT/kg)
 *
 * The product-list entry (PD_CALCIUM_CARBONATE) is an ordinary CATALOG product: it is NOT wired into the ration engine, so it
 * cannot take the place of ক্যালসিয়াম মাস্টার or DCP. It needs a selling price (the catalogue refuses 0), and none is invented —
 * pass it with --price. Each step is skipped when it already exists, so the script can be run again safely.
 *
 * Safety: DCP (BD_DCP), ক্যালসিয়াম মাস্টার (PD_CALCIUM_MASTER) and every saved ration are not touched. The ingredient is MANUAL-only
 * (the engine never adds it by itself) and has NO price: it cannot enter a ration until a price is set — no price is invented here.
 * Every number is a starting default stored in the database; the supplier COA (see FeedIngredientSpec) overrides it per supplier / batch.
 */
import type { IngredientProfile } from '../src/modules/feed-formulation/core/index.js';
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

const PROFILE: IngredientProfile = {
  code: 'MIN-CAL-CARB',
  custom: true,
  nameEn: 'Calcium Carbonate (Feed Grade)',
  nameBn: 'ক্যালসিয়াম কার্বনেট (ফিড গ্রেড)',
  shortName: 'Feed Calcium',
  chemicalFormula: 'CaCO3',
  categoryLabel: 'Mineral Supplement',
  primaryFunction: 'Calcium supplementation without intentionally adding phosphorus.',
  primaryFunctionBn: 'ফসফরাস না বাড়িয়ে ক্যালসিয়াম সরবরাহ করা',
  klass: 'MINERAL',
  selection: 'MANUAL',
  // Defaults inside the usual feed-grade band (Ca 38–40 %, theoretical 40 %); the supplier COA decides the real value.
  composition: { dmPercent: 99, caPercent: 39, pPercent: 0, cpPercent: 0, tdnPercent: 0, meValueMjPerKg: 0, ndfPercent: 0 },
  compositionRange: { caPercent: { min: 38, max: 40 } },
  evidence: 'PROXY',
  sourceNote: 'Feed-grade limestone, CaCO3. Default values; replace with the supplier COA / lab analysis (phosphorus 0 % unless the lab finds otherwise). Vet to confirm.',
  // DRAFT cap: calcium sources are limited so the ration does not turn calcium-heavy; the vet confirms the number.
  limits: { maxPercentDm: 2 },
  noteBn: 'ফসফরাস ছাড়া ক্যালসিয়াম — নিজে বেছে নিলে তবেই রেশনে আসবে; ডিসিপি বদলায় না। দাম দিতে হবে।',
};

async function main(): Promise<void> {
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  const { saveIngredientProfile, listIngredientAudit, getIngredientConfig, createPdProduct, savePdProduct } = await import('../src/modules/feed-formulation/service/feed-store.prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  try {
    await run({ saveIngredientProfile, listIngredientAudit, getIngredientConfig, createPdProduct, savePdProduct });
  } finally {
    await disconnectPrisma();
  }
}

const PD_CODE = 'PD_CALCIUM_CARBONATE';

async function run(api: {
  saveIngredientProfile: typeof import('../src/modules/feed-formulation/service/feed-store.prisma.js').saveIngredientProfile;
  listIngredientAudit: typeof import('../src/modules/feed-formulation/service/feed-store.prisma.js').listIngredientAudit;
  getIngredientConfig: typeof import('../src/modules/feed-formulation/service/feed-store.prisma.js').getIngredientConfig;
  createPdProduct: typeof import('../src/modules/feed-formulation/service/feed-store.prisma.js').createPdProduct;
  savePdProduct: typeof import('../src/modules/feed-formulation/service/feed-store.prisma.js').savePdProduct;
}): Promise<void> {
  const { saveIngredientProfile, listIngredientAudit, getIngredientConfig, createPdProduct, savePdProduct } = api;
  const apply = process.argv.includes('--apply');
  const cfg = await getIngredientConfig();
  if (cfg.items[PROFILE.code]) {
    console.log(`${PROFILE.code} already exists — ingredient step skipped.`);
  } else {
    console.log(apply ? 'Creating' : 'DRY-RUN (use --apply). Would create', JSON.stringify(PROFILE, null, 2));
    if (apply) {
      const res = await saveIngredientProfile('system:seed-calcium-carbonate', PROFILE, 'Calcium Carbonate (Feed Grade) added next to DCP (no replacement)', 'create');
      if (!res.ok) {
        console.error(`FAILED [${res.code}] ${res.message}`);
        process.exitCode = 1;
        return;
      }
      console.log('Created', res.data.code, '— audit entries:', (await listIngredientAudit(PROFILE.code)).length);
    }
  }

  // ---- the same material as a product in the "পণ্য তালিকা ও বিস্তারিত" list (catalogue only, not engine-linked)
  const i = process.argv.indexOf('--price');
  const price = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  if (!(Number.isFinite(price) && price > 0)) {
    console.log(`\nProduct list entry ${PD_CODE}: NOT created — give the selling price, e.g.  --apply --price 45  (BDT per kg; none is invented).`);
    return;
  }
  if (!apply) {
    console.log(`\nDRY-RUN: would also create product ${PD_CODE} (CATALOG, category MINERAL, price ${price} Tk/kg).`);
    return;
  }
  const made = await createPdProduct(
    'system:seed-calcium-carbonate',
    { code: PD_CODE, nameBn: 'ক্যালসিয়াম কার্বনেট (ফিড গ্রেড)', nameEn: 'Calcium Carbonate (Feed Grade)', category: 'MINERAL', defaultPriceTkPerKg: price, taglineBn: 'ফসফরাস ছাড়া ক্যালসিয়াম' },
    'Calcium Carbonate (Feed Grade) listed in the product catalogue (separate from Calcium Master / DCP)',
  );
  if (!made.ok && made.code !== 'CODE_EXISTS') {
    console.error(`FAILED [${made.code}] ${made.message}`);
    process.exitCode = 1;
    return;
  }
  if (!made.ok) {
    console.log(`${PD_CODE} already exists — product step skipped.`);
    return;
  }
  const filled = await savePdProduct(
    'system:seed-calcium-carbonate',
    PD_CODE,
    {
      aimBn: 'ফসফরাস না বাড়িয়ে ক্যালসিয়াম দেওয়া। ডিসিপি ও ক্যালসিয়াম মাস্টারের বিকল্প নয়, আলাদা উপাদান।',
      dmPercent: 99,
      caPercentAsFed: 39,
      pPercentAsFed: 0,
      evidence: 'PROXY',
      sourceNote: 'Feed-grade CaCO3 (Ca 38–40 %, default 39 %). Replace with the supplier COA. Vet to confirm.',
      packSizesKg: [25, 50],
    },
    'Nutrition defaults for Calcium Carbonate (Feed Grade)',
  );
  console.log(filled.ok ? `Created product ${PD_CODE}` : `Product created, but details not saved [${filled.code}] ${filled.message}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
