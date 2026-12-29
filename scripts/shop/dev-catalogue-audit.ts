/**
 * Read-only census of the shop catalogue, for the delivery report and for anyone asking why a
 * shelf is empty: how many products and medicines exist, how many carry our own price, and how
 * many are hidden only because nobody has priced them.
 *
 *   npx tsx scripts/shop/dev-catalogue-audit.ts
 */
import { prisma } from '../../src/compat/legacy-prisma.js';

async function main() {
  const [
    products,
    productsActive,
    productVariants,
    productVariantsPriced,
    medicines,
    medicinesActive,
    medicineVariants,
    medicineVariantsPriced,
    own,
  ] = await Promise.all([
    prisma.catalogProduct.count(),
    prisma.catalogProduct.count({ where: { isActive: true } }),
    prisma.catalogProductVariant.count({ where: { isActive: true } }),
    prisma.catalogProductVariant.count({ where: { isActive: true, sellPriceBdt: { gt: 0 } } }),
    prisma.catalogMedicine.count(),
    prisma.catalogMedicine.count({ where: { isActive: true } }),
    prisma.catalogMedicineVariant.count(),
    prisma.catalogMedicineVariant.count({ where: { priceSellBdt: { gt: 0 } } }),
    prisma.pdCatalogProduct.count({ where: { archivedAt: null } }),
  ]);

  console.log(
    JSON.stringify(
      {
        products: {
          all: products,
          active: productsActive,
          variants: productVariants,
          pricedVariants: productVariantsPriced,
          unpricedVariants: productVariants - productVariantsPriced,
        },
        medicines: {
          all: medicines,
          active: medicinesActive,
          variants: medicineVariants,
          pricedVariants: medicineVariantsPriced,
          unpricedVariants: medicineVariants - medicineVariantsPriced,
        },
        ownProducts: { all: own },
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  // Prisma keeps its pool open, so the process would hang and the printed census never flush.
  .finally(() => prisma.$disconnect())
  .then(() => process.exit(process.exitCode ?? 0));
