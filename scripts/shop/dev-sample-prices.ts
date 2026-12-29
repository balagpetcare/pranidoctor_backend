/**
 * Development sample prices for the shop.
 *
 * Our prices (`CatalogProductVariant.sellPriceBdt`, `CatalogMedicineVariant.priceSellBdt`) come from
 * the shop admin and are still empty, so the shop would show nothing buyable. This fills a small,
 * believable sample so the app can be tested against real rows:
 *
 *  - a price is set only where a real, dated outside price exists for that variant
 *    (`CatalogProductSource.priceBdt` with `lastSeenAt`, or `CatalogMedicineVariant.priceRefBdt`);
 *  - the sample price is 90 to 110 percent of that outside price, rounded to 5 taka — never a hash;
 *  - about eighty items across the departments, at least fifteen of them products where several
 *    variants carry a price, so "৳ ১২০ থেকে" has data;
 *  - everything else stays without a price, so "এখন পাওয়া যাচ্ছে না" can be tested.
 *
 * Rules, enforced here rather than trusted to the caller:
 *  - refuses any database that is not on 127.0.0.1 / localhost / ::1;
 *  - dry run unless `--apply` or `--undo` is passed;
 *  - never overwrites a row that already has our price;
 *  - writes the previous values to a manifest so `--undo` restores them exactly.
 *
 * Usage:
 *   npx tsx scripts/shop/dev-sample-prices.ts            (dry run: prints the plan)
 *   npx tsx scripts/shop/dev-sample-prices.ts --apply
 *   npx tsx scripts/shop/dev-sample-prices.ts --undo
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { prisma, disconnectPrisma } from '../../src/compat/legacy-prisma.js';

const here = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(here, 'dev-sample-prices.manifest.json');
const DEFAULT_LIMIT = 80;
/** Departments the sample must cover, in the order the shop shows them. */
const DEPARTMENTS = [
  'medicine',
  'vitamin-mineral',
  'pet-food',
  'disinfectant-cleaning',
  'clinical-supplies',
  'coat-skin-care',
  'collar-belt-rope',
  'toys',
  'other',
] as const;
const PER_DEPARTMENT_PRODUCTS = 8;
const MEDICINE_SAMPLES = 10;
/** Products that must carry prices on several variants, so the "from" price is real. */
const MULTI_VARIANT_PRODUCTS = 15;
/** A believable shelf price. Anything outside this is a broken source row, not a price. */
const MIN_PRICE = 20;
const MAX_PRICE = 20_000;

type StockState = 'IN_STOCK' | 'LIMITED' | 'OUT_OF_STOCK' | 'UNKNOWN';

type Plan = {
  kind: 'PRODUCT' | 'MEDICINE';
  variantId: string;
  catalogId: string;
  code: string;
  label: string;
  oldPrice: string | null;
  newPrice: string;
  oldStock: StockState | null;
  newStock: StockState;
  /** Where the number came from: the site and the day it was seen, or `reference`. */
  from: string;
};

/** Deterministic 0..1 from a string, so a rerun after `--undo` produces the same numbers. */
function hash01(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/** 90 to 110 percent of a real outside price, rounded to 5 taka. */
function samplePrice(code: string, outsideBdt: number): string {
  const factor = 0.9 + hash01(code) * 0.2;
  return String(Math.max(5, Math.round((outsideBdt * factor) / 5) * 5));
}

function sampleStock(code: string): StockState {
  const r = hash01(`stock:${code}`);
  if (r > 0.9) return 'OUT_OF_STOCK';
  if (r > 0.78) return 'LIMITED';
  return 'IN_STOCK';
}

function believable(price: number | null): price is number {
  return price !== null && Number.isFinite(price) && price >= MIN_PRICE && price <= MAX_PRICE;
}

/** The middle of a variant's source prices, so one broken row cannot set the sample. */
function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

function assertLocalDatabase(): void {
  const url = process.env['DATABASE_URL'] ?? '';
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error('DATABASE_URL is missing or unreadable; refusing to write.');
  }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error(`DATABASE_URL points at "${host}", not a local database. Refusing to write.`);
  }
}

/** A price two independent sites agree on is believable; a lone huge figure is not. */
const LONE_PRICE_CEILING = 1500;

type CandidateVariant = {
  id: string;
  code: string;
  productId: string;
  label: string;
  /** The middle of the believable outside prices for this variant. */
  outside: number;
  /** Where the number came from, for the dry-run print. */
  from: string;
};

/**
 * Variants of the given products that carry a believable outside price and no price of ours yet.
 * A source price counts only when a second source for the same product agrees within 3x, or when it
 * is a plausible shelf price on its own — a row whose decimal point was lost never qualifies.
 */
async function pricedVariants(productIds: string[]): Promise<Map<string, CandidateVariant[]>> {
  if (!productIds.length) return new Map();
  const [rows, allSources] = await Promise.all([
    prisma.catalogProductVariant.findMany({
      where: { isActive: true, sellPriceBdt: null, productId: { in: productIds } },
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        productId: true,
        product: { select: { nameBn: true, nameEn: true } },
        sources: {
          where: { isActive: true, priceBdt: { not: null } },
          orderBy: { priceBdt: 'asc' },
          select: { priceBdt: true, siteName: true, lastSeenAt: true },
        },
      },
    }),
    prisma.catalogProductSource.findMany({
      where: { productId: { in: productIds }, isActive: true, priceBdt: { not: null } },
      select: { productId: true, priceBdt: true },
    }),
  ]);

  const perProduct = new Map<string, number[]>();
  for (const row of allSources) {
    const price = Number(row.priceBdt);
    if (!believable(price)) continue;
    const list = perProduct.get(row.productId) ?? [];
    list.push(price);
    perProduct.set(row.productId, list);
  }

  const byProduct = new Map<string, CandidateVariant[]>();
  for (const row of rows) {
    const siblings = perProduct.get(row.productId) ?? [];
    const usable = row.sources
      .filter((s) => believable(Number(s.priceBdt)))
      .filter((s) => {
        const price = Number(s.priceBdt);
        // Two independent rows near this price, or a plausible shelf price on its own.
        const agree = siblings.filter((other) => other >= price / 3 && other <= price * 3).length;
        return agree >= 2 || price <= LONE_PRICE_CEILING;
      });
    if (!usable.length) continue;
    const outside = median(usable.map((s) => Number(s.priceBdt)));
    if (outside === null) continue;
    const best = usable[0];
    const list = byProduct.get(row.productId) ?? [];
    list.push({
      id: row.id,
      code: row.code,
      productId: row.productId,
      label: (row.product.nameBn ?? '').trim() || row.product.nameEn,
      outside,
      from: `${best?.siteName ?? 'reference'} ${best?.lastSeenAt ? best.lastSeenAt.toISOString().slice(0, 10) : 'no date'}`,
    });
    byProduct.set(row.productId, list);
  }
  return byProduct;
}

async function readProductPlans(limit: number): Promise<Plan[]> {
  const maps = await prisma.shopCategoryMap.findMany({
    where: { departmentKey: { in: [...DEPARTMENTS] } },
    select: { categoryId: true, departmentKey: true },
  });
  const byDepartment = new Map<string, string[]>();
  for (const row of maps) {
    const list = byDepartment.get(row.departmentKey) ?? [];
    list.push(row.categoryId);
    byDepartment.set(row.departmentKey, list);
  }

  const plans: Plan[] = [];
  const usedProducts = new Set<string>();

  for (const department of DEPARTMENTS) {
    const categoryIds = byDepartment.get(department) ?? [];
    if (!categoryIds.length) continue;
    // Products with a photo first: a card without a picture proves less.
    const products = await prisma.catalogProduct.findMany({
      where: { isActive: true, archivedAt: null, categoryId: { in: categoryIds }, images: { some: {} } },
      orderBy: { createdAt: 'desc' },
      take: PER_DEPARTMENT_PRODUCTS * 6,
      select: { id: true },
    });
    const variants = await pricedVariants(products.map((p) => p.id));
    let taken = 0;
    for (const product of products) {
      if (taken >= PER_DEPARTMENT_PRODUCTS) break;
      const list = variants.get(product.id) ?? [];
      const variant = list[0];
      if (!variant) continue;
      plans.push(await productPlan(variant));
      usedProducts.add(product.id);
      taken += 1;
    }
  }

  // Several variants of the same product, so "৳ ১২০ থেকে" has real data behind it.
  const extra = await multiVariantProducts(200);
  let added = 0;
  for (const productId of extra) {
    const list = (await pricedVariants([productId])).get(productId) ?? [];
    const variants = list.filter((variant) => !plans.some((p) => p.variantId === variant.id)).slice(0, 3);
    if (!variants.length) continue;
    for (const variant of variants) plans.push(await productPlan(variant));
    added += 1;
    if (added >= MULTI_VARIANT_PRODUCTS) break;
  }
  if (process.env['SHOP_SAMPLE_DEBUG']) console.log(`multi-variant candidates: ${extra.length}, added: ${added}`);
  return plans;
}

/** Products whose two or more variants both carry a believable outside price. */
async function multiVariantProducts(take: number): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ productId: string }>>`
    SELECT v."productId" AS "productId"
    FROM "CatalogProductVariant" v
    JOIN "CatalogProductSource" s ON s."variantId" = v.id AND s."isActive" = true AND s."priceBdt" BETWEEN ${MIN_PRICE} AND ${LONE_PRICE_CEILING}
    JOIN "CatalogProduct" p ON p.id = v."productId" AND p."isActive" = true AND p."archivedAt" IS NULL
    WHERE v."isActive" = true AND v."sellPriceBdt" IS NULL
    GROUP BY v."productId"
    HAVING COUNT(DISTINCT v.id) >= 2
    ORDER BY COUNT(DISTINCT v.id) DESC, v."productId" ASC
    LIMIT ${take}`;
  return rows.map((row) => row.productId);
}

async function productPlan(variant: CandidateVariant): Promise<Plan> {
  return {
    kind: 'PRODUCT',
    variantId: variant.id,
    catalogId: variant.productId,
    code: variant.code,
    label: variant.label,
    oldPrice: null,
    newPrice: samplePrice(variant.code, variant.outside),
    oldStock: null,
    newStock: sampleStock(variant.code),
    from: variant.from,
  };
}

async function readMedicinePlans(): Promise<Plan[]> {
  // Supplements first: they need no prescription, so they can be bought in a test walk-through.
  // A few MEDICINE rows are included so the prescription path has real data behind it.
  const rows = await prisma.catalogMedicineVariant.findMany({
    where: { priceSellBdt: null, priceRefBdt: { gte: MIN_PRICE, lte: MAX_PRICE } },
    orderBy: [{ medicine: { brandName: 'asc' } }, { code: 'asc' }],
    take: 400,
    select: {
      id: true,
      code: true,
      priceRefBdt: true,
      images: true,
      medicine: { select: { id: true, brandName: true, productType: true } },
    },
  });

  const withImage = rows.filter((row) => Array.isArray(row.images) && row.images.length > 0);
  const supplements = withImage.filter((row) => row.medicine.productType === 'SUPPLEMENT');
  const medicines = withImage.filter((row) => row.medicine.productType !== 'SUPPLEMENT');

  const picked = [...supplements.slice(0, MEDICINE_SAMPLES - 3), ...medicines.slice(0, 3)];
  return picked.slice(0, MEDICINE_SAMPLES).map((row) => ({
    kind: 'MEDICINE' as const,
    variantId: row.id,
    catalogId: row.medicine.id,
    code: row.code,
    label: row.medicine.brandName,
    oldPrice: null,
    newPrice: samplePrice(row.code, Number(row.priceRefBdt)),
    oldStock: null,
    newStock: sampleStock(row.code),
    from: 'imported reference price',
  }));
}

async function readExistingStock(kind: 'PRODUCT' | 'MEDICINE', variantIds: string[]) {
  const rows = await prisma.shopVariantStock.findMany({
    where: { kind, variantId: { in: variantIds } },
    select: { variantId: true, state: true },
  });
  return new Map(rows.map((row) => [row.variantId, row.state as StockState]));
}

/** The rows we would touch, with the exact previous values, so `--undo` can restore them. */
async function buildPlan(limit: number): Promise<Plan[]> {
  const medicines = await readMedicinePlans();
  const products = await readProductPlans(limit);
  const budget = Math.max(1, limit - medicines.length);

  // Products with more than one priced variant come first, so the cut never removes them.
  const groups = new Map<string, Plan[]>();
  for (const plan of products) {
    const list = groups.get(plan.catalogId) ?? [];
    list.push(plan);
    groups.set(plan.catalogId, list);
  }
  const kept: Plan[] = [];
  for (const list of groups.values()) if (list.length > 1) kept.push(...list);
  for (const list of groups.values()) if (list.length === 1 && list[0]) kept.push(list[0]);

  const plan: Plan[] = [...kept.slice(0, budget), ...medicines];

  const productStock = await readExistingStock('PRODUCT', products.map((p) => p.variantId));
  const medicineStock = await readExistingStock('MEDICINE', medicines.map((m) => m.variantId));
  for (const item of plan) {
    const previous = (item.kind === 'PRODUCT' ? productStock : medicineStock).get(item.variantId);
    item.oldStock = previous ?? null;
  }
  return plan;
}

async function apply(plan: Plan[]): Promise<void> {
  for (const item of plan) {
    if (item.kind === 'PRODUCT') {
      await prisma.catalogProductVariant.updateMany({
        where: { id: item.variantId, sellPriceBdt: null },
        data: { sellPriceBdt: item.newPrice },
      });
    } else {
      await prisma.catalogMedicineVariant.updateMany({
        where: { id: item.variantId, priceSellBdt: null },
        data: { priceSellBdt: item.newPrice },
      });
    }
    await prisma.shopVariantStock.upsert({
      where: { kind_variantId: { kind: item.kind, variantId: item.variantId } },
      create: {
        kind: item.kind,
        variantId: item.variantId,
        state: item.newStock,
        note: 'development sample',
      },
      update: { state: item.newStock, note: 'development sample' },
    });
  }
}

async function undo(): Promise<number> {
  if (!existsSync(MANIFEST)) throw new Error(`No manifest at ${MANIFEST}; nothing to undo.`);
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as { appliedAt: string; items: Plan[] };
  let restored = 0;
  for (const item of manifest.items) {
    if (item.kind === 'PRODUCT') {
      await prisma.catalogProductVariant.updateMany({
        where: { id: item.variantId, sellPriceBdt: item.newPrice },
        data: { sellPriceBdt: item.oldPrice },
      });
    } else {
      await prisma.catalogMedicineVariant.updateMany({
        where: { id: item.variantId, priceSellBdt: item.newPrice },
        data: { priceSellBdt: item.oldPrice },
      });
    }
    if (item.oldStock === null) {
      await prisma.shopVariantStock.deleteMany({
        where: { kind: item.kind, variantId: item.variantId, state: item.newStock },
      });
    } else {
      await prisma.shopVariantStock.updateMany({
        where: { kind: item.kind, variantId: item.variantId },
        data: { state: item.oldStock, note: 'development sample (restored)' },
      });
    }
    restored += 1;
  }
  return restored;
}

async function main(): Promise<void> {
  assertLocalDatabase();
  const applyFlag = process.argv.includes('--apply');
  const undoFlag = process.argv.includes('--undo');
  const limitArg = process.argv.find((arg) => arg.startsWith('--limit='));
  const limit = limitArg ? Number(limitArg.split('=')[1]) : DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('--limit must be an integer between 1 and 200');
  }

  if (undoFlag) {
    const restored = await undo();
    console.log(`undo: restored ${restored} items from ${MANIFEST}`);
    return;
  }

  const plan = await buildPlan(limit);
  if (!plan.length) {
    console.log('nothing to sample: no variant has both a believable outside price and no price of ours');
    return;
  }
  const byKind = new Map<string, number>();
  for (const item of plan) byKind.set(item.kind, (byKind.get(item.kind) ?? 0) + 1);
  const multiVariant = [...new Set(plan.map((item) => item.catalogId))]
    .map((id) => plan.filter((item) => item.catalogId === id).length)
    .filter((count) => count > 1).length;
  console.log(
    `plan: ${plan.length} items (${[...byKind].map(([k, v]) => `${k}=${v}`).join(', ')}), ${multiVariant} products with several priced variants`,
  );
  for (const item of plan.slice(0, 10)) {
    console.log(`  ${item.kind} ${item.code} "${item.label}" ৳${item.newPrice} from ${item.from} stock ${item.newStock}`);
  }
  if (plan.length > 10) console.log(`  ... ${plan.length - 10} more`);

  if (!applyFlag) {
    console.log('dry run: pass --apply to write, or --undo to reverse a previous write');
    return;
  }

  await apply(plan);
  mkdirSync(dirname(MANIFEST), { recursive: true });
  writeFileSync(
    MANIFEST,
    JSON.stringify({ appliedAt: new Date().toISOString(), database: 'local', items: plan }, null, 2),
    'utf8',
  );
  console.log(`applied: ${plan.length} items written, manifest at ${MANIFEST}`);
  console.log('undo with: npx tsx scripts/shop/dev-sample-prices.ts --undo');
}

main()
  .then(() => disconnectPrisma())
  .then(() => process.exit(0))
  .catch(async (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    await disconnectPrisma().catch(() => undefined);
    process.exit(1);
  });
