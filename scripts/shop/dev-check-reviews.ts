import { prisma, disconnectPrisma } from '../../src/compat/legacy-prisma.js';

async function main() {
  const reviews = await prisma.shopReview.findMany({
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: { id: true, rating: true, body: true, createdAt: true, orderItemId: true },
  });
  console.log(JSON.stringify(reviews, null, 2));
  const item = await prisma.shopOrderItem.findMany({
    where: { review: { isNot: null } },
    select: { id: true, nameBn: true },
  });
  console.log('reviewed items:', item.length);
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
