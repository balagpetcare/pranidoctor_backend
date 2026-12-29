/**
 * B6: read-only audit of the prices the import took from other shops' sites.
 *
 * A row is suspicious when it is more than three times, or less than a third of, our own price for
 * the same variant — the guard the shop now applies before showing a comparison. The likely cause is
 * printed per row: a lost decimal point (their price / 100 lands next to ours), a paisa/poisha figure,
 * or a genuinely different pack. Nothing is written: this script only reads.
 *
 *   npx tsx scripts/shop/audit-source-prices.ts
 */
import { prisma, disconnectPrisma } from '../../src/compat/legacy-prisma.js';

type Row = {
  id: string;
  siteName: string;
  priceBdt: string | null;
  lastSeenAt: string | null;
  url: string;
  ourPrice: string | null;
  productCode: string | null;
  productName: string | null;
};

type Verdict = 'decimal point lost' | 'paisa amount' | 'different pack or stale' | 'no price of ours to compare';

function verdictOf(theirs: number, ours: number | null): Verdict {
  if (ours === null || ours <= 0) return 'no price of ours to compare';
  const hundredth = theirs / 100;
  if (hundredth >= ours / 3 && hundredth <= ours * 3) return 'decimal point lost';
  if (Number.isInteger(theirs) && theirs % 100 === 0 && theirs >= 5000) return 'paisa amount';
  return 'different pack or stale';
}

async function main(): Promise<void> {
  // Touching the compat client installs the singleton Prisma reads through.
  await prisma.catalogProductSource.count({});
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT s.id, s."siteName", s."priceBdt"::text AS "priceBdt", s."lastSeenAt"::text AS "lastSeenAt", s.url,
           v."sellPriceBdt"::text AS "ourPrice", v.code AS "productCode", p."nameEn" AS "productName"
    FROM "CatalogProductSource" s
    LEFT JOIN "CatalogProductVariant" v ON v.id = s."variantId"
    LEFT JOIN "CatalogProduct" p ON p.id = s."productId"
    WHERE s."isActive" = true AND s."priceBdt" IS NOT NULL AND s."priceBdt" > 0
    ORDER BY s."siteName" ASC, s."priceBdt" DESC`;

  const perSite = new Map<string, { total: number; suspicious: number }>();
  const suspicious: Array<{ row: Row; theirs: number; ours: number | null; ratio: number | null; verdict: Verdict }> = [];

  for (const row of rows) {
    const theirs = Number(row.priceBdt);
    const ours = row.ourPrice === null ? null : Number(row.ourPrice);
    const ratio = ours && ours > 0 ? theirs / ours : null;
    const bucket = perSite.get(row.siteName) ?? { total: 0, suspicious: 0 };
    bucket.total += 1;
    const bad = ratio === null ? theirs >= 20_000 : ratio > 3 || ratio < 1 / 3;
    if (bad) {
      bucket.suspicious += 1;
      suspicious.push({ row, theirs, ours, ratio, verdict: verdictOf(theirs, ours) });
    }
    perSite.set(row.siteName, bucket);
  }

  console.log(`source rows with a price: ${rows.length}`);
  console.log('');
  console.log('per site:');
  for (const [site, bucket] of [...perSite].sort((a, b) => b[1].suspicious - a[1].suspicious)) {
    console.log(`  ${site.padEnd(24)} suspicious ${String(bucket.suspicious).padStart(4)} of ${String(bucket.total).padStart(4)}`);
  }

  const byVerdict = new Map<Verdict, number>();
  for (const item of suspicious) byVerdict.set(item.verdict, (byVerdict.get(item.verdict) ?? 0) + 1);
  console.log('');
  console.log('suspicious rows by likely cause:');
  for (const [verdict, count] of [...byVerdict].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${verdict.padEnd(28)} ${count}`);
  }

  // Examples worth reading first: those we can compare against our own price, worst ratio first.
  const comparable = suspicious
    .filter((item) => item.ratio !== null)
    .sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0));
  const examples = [...comparable, ...suspicious.filter((item) => item.ratio === null)];

  console.log('');
  console.log(`ten examples (${suspicious.length} suspicious in all, ${comparable.length} comparable with our price):`);
  for (const item of examples.slice(0, 10)) {
    const seen = item.row.lastSeenAt ? item.row.lastSeenAt.slice(0, 10) : 'no date';
    console.log(
      `  ${item.row.siteName} ${item.row.productCode ?? '?'} "${(item.row.productName ?? '').slice(0, 40)}"` +
        ` theirs=৳${item.theirs} ours=${item.ours === null ? 'none' : `৳${item.ours}`}` +
        `${item.ratio === null ? '' : ` x${item.ratio.toFixed(0)}`} seen ${seen} -> ${item.verdict}`,
    );
    console.log(`      ${item.row.url.slice(0, 110)}`);
  }
}

main()
  .then(async () => {
    await disconnectPrisma();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error instanceof Error ? error.message : error);
    await disconnectPrisma().catch(() => undefined);
    process.exit(1);
  });
