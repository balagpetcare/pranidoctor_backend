// READ-ONLY: shows how the given brands appear in the database (brand column vs product names). Writes nothing.
//   npx tsx scripts/catalog-products/check-brands.mjs
const NAMES = ['Wanpy','Bioline','Smart Heart','Royal Canin','Kaniva','Whiskas','Pramy','Bellotta','Lara','Nekko','Drools','Reflex Plus','Versele-Laga','Jungle','Sheba'];
const { openDb } = await import('../catalog-medicine/db.js');
const { prisma, close } = await openDb();
try {
  const [total, withBrand, pet] = await Promise.all([
    prisma.catalogProduct.count(),
    prisma.catalogProduct.count({ where: { brandId: { not: null } } }),
    prisma.catalogProduct.count({ where: { audience: 'PET' } }),
  ]);
  console.log(`products: ${total}, with brand: ${withBrand}, without brand: ${total - withBrand}, audience PET: ${pet}`);
  console.log('brand'.padEnd(14), 'brand-row', 'products-linked', 'name-contains', 'name-contains-but-no-brand');
  for (const n of NAMES) {
    const row = await prisma.catalogBrand.findFirst({ where: { name: { equals: n, mode: 'insensitive' } }, select: { id: true } });
    const linked = row ? await prisma.catalogProduct.count({ where: { brandId: row.id } }) : 0;
    const inName = await prisma.catalogProduct.count({ where: { nameEn: { contains: n, mode: 'insensitive' } } });
    const noBrand = await prisma.catalogProduct.count({ where: { nameEn: { contains: n, mode: 'insensitive' }, brandId: null } });
    console.log(n.padEnd(14), String(row ? 'yes' : 'no').padEnd(9), String(linked).padEnd(15), String(inName).padEnd(13), noBrand);
  }
  const top = await prisma.catalogBrand.findMany({ orderBy: { products: { _count: 'desc' } }, take: 8, select: { name: true, _count: { select: { products: true } } } });
  console.log('\ntop brands now in the database:');
  for (const b of top) console.log(' ', b.name, b._count.products);
} finally {
  await close();
}
