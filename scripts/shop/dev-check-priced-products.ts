import { prisma, disconnectPrisma } from '../../src/compat/legacy-prisma.js';

/**
 * How many catalogue rows can actually be bought: a product or medicine with at least one active
 * variant that carries our own selling price. Read-only.
 */
async function main() {
  const productsWithPrice = await prisma.catalogProduct.findMany({
    where: { isActive: true, variants: { some: { isActive: true, sellPriceBdt: { gt: 0 } } } },
    select: { id: true },
  });
  const productsAll = await prisma.catalogProduct.count({ where: { isActive: true } });

  const medicinesWithPrice = await prisma.catalogMedicine.findMany({
    where: { isActive: true, variants: { some: { priceSellBdt: { gt: 0 } } } },
    select: { id: true },
  });
  const medicinesAll = await prisma.catalogMedicine.count({ where: { isActive: true } });

  console.log({
    productsAll,
    productsWithPrice: productsWithPrice.length,
    productsWithoutPrice: productsAll - productsWithPrice.length,
    medicinesAll,
    medicinesWithPrice: medicinesWithPrice.length,
    medicinesWithoutPrice: medicinesAll - medicinesWithPrice.length,
  });
}

main()
  .then(async () => {
    await disconnectPrisma();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error);
    await disconnectPrisma();
    process.exit(1);
  });
