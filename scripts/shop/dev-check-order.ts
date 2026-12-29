import { prisma, disconnectPrisma } from '../../src/compat/legacy-prisma.js';

async function main() {
  const order = await prisma.shopOrder.findFirst({
    orderBy: { placedAt: 'desc' },
    select: {
      orderNo: true,
      status: true,
      subtotalBdt: true,
      discountBdt: true,
      deliveryBdt: true,
      totalBdt: true,
      items: {
        select: {
          nameBn: true,
          variantName: true,
          unitPriceBdt: true,
          quantity: true,
          lineTotalBdt: true,
        },
      },
    },
  });
  console.log(JSON.stringify(order, null, 2));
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
