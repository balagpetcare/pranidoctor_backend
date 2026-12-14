// Saves every product-side table to data/backups/products-<time>/<table>.json (read-only; no pg_dump needed).
//   npx tsx scripts/catalog-products/backup-products.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { openDb } = await import('../catalog-medicine/db.js');
const { prisma, close } = await openDb();
const dir = resolve(here, '../../../data/backups', `products-${new Date().toISOString().replace(/[:.]/g, '-')}`);
mkdirSync(dir, { recursive: true });
const tables = ['catalogBrand', 'catalogProductCategory', 'catalogProduct', 'catalogProductVariant', 'catalogProductSource', 'catalogProductPrice', 'catalogProductImage', 'catalogProductAudit'];
try {
  for (const t of tables) {
    const rows = await prisma[t].findMany();
    writeFileSync(resolve(dir, `${t}.json`), JSON.stringify(rows));
    console.log(`${t}: ${rows.length} rows`);
  }
  console.log(`backup saved in ${dir}`);
} finally {
  await close();
}
