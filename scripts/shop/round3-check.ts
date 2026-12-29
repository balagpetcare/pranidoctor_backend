/**
 * Round 3 checks for the catalogue reads. Read-only.
 *
 *   npx tsx scripts/shop/round3-check.ts
 */
import { listDepartments, listProducts, productById } from '../../src/modules/shop/shop.catalog.js';
import { prisma, disconnectPrisma } from '../../src/compat/legacy-prisma.js';

function ms(start: number): string {
  return `${Date.now() - start} ms`;
}

async function main(): Promise<void> {
  // Touching the compat client first installs the singleton the shop module reads through.
  await prisma.catalogProduct.count({});
  const departments = await listDepartments();
  let sum = 0;
  for (const d of departments) {
    sum += d.count;
    console.log(`DEPT ${d.key.padEnd(24)} ${String(d.count).padStart(7)}  subs=${d.subs.length}`);
  }
  const [products, medicines] = await Promise.all([
    prisma.catalogProduct.count({ where: { isActive: true, archivedAt: null } }),
    prisma.catalogMedicine.count({ where: { isActive: true, reviewStatus: 'ACTIVE' } }),
  ]);
  console.log(`SUM departmentCounts=${sum} visibleProducts=${products} visibleMedicines=${medicines} target=${products + medicines}`);

  for (const query of [
    { label: 'page 1', q: {} },
    { label: 'page 1 in medicine', q: { department: 'medicine' } },
    { label: 'page 2', q: { page: 2 } },
    { label: 'past the end', q: { page: 999 } },
    { label: 'search', q: { q: 'brush' } },
    { label: 'price asc', q: { sort: 'price_asc' } },
    { label: 'price desc', q: { sort: 'price_desc' } },
    { label: 'in stock only', q: { inStockOnly: true } },
    { label: 'animal cat', q: { animal: 'cat' } },
    { label: 'animal duck', q: { animal: 'duck' } },
    { label: 'other department', q: { department: 'other' } },
  ] as Array<{ label: string; q: Record<string, unknown> }>) {
    const started = Date.now();
    const page = await listProducts({ limit: 20, ...(query.q as object) });
    const first = page.items[0];
    console.log(
      `LIST ${query.label.padEnd(22)} ${ms(started).padStart(8)} total=${String(page.total).padStart(6)} rows=${page.items.length} hasMore=${page.hasMore} animals=${page.animals.map((a) => `${a.key}:${a.count}`).join(',') || '-'}`,
    );
    if (first) {
      console.log(`      first: ${first.kind} "${first.name}" price=${first.priceBdt} avail=${first.availability} photo=${first.photo ? 'yes' : 'no'} variants=${first.variantCount}`);
    }
  }

  const unpriced = await prisma.catalogProduct.findFirst({
    where: { isActive: true, archivedAt: null, variants: { some: { isActive: true, sellPriceBdt: null } } },
    select: { id: true },
  });
  if (unpriced) {
    const detail = await productById('PRODUCT', unpriced.id);
    console.log(
      `DETAIL unpriced ${detail.id} name="${detail.name}" variants=${detail.variants.length} availability=${detail.variants.map((v) => v.availability).join(',')} comparison=${detail.comparison ? 'yes' : 'no'}`,
    );
  }

  const priced = await prisma.catalogProductVariant.findFirst({
    where: { isActive: true, sellPriceBdt: { not: null } },
    select: { productId: true },
  });
  if (priced) {
    const detail = await productById('PRODUCT', priced.productId);
    console.log(`DETAIL priced name="${detail.name}" photos=${detail.photos.length} comparisonRows=${detail.comparison?.rows.length ?? 0} description=${detail.description ? 'yes' : 'no'} related=${detail.related.length}`);
  }
}

main()
  .then(async () => {
    await disconnectPrisma();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error instanceof Error ? error.stack : error);
    await disconnectPrisma();
    process.exit(1);
  });
