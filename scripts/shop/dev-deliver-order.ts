/**
 * Development helper: walks the newest shop order to DELIVERED so the customer app has a finished
 * order to show (S19 past orders, S20 return, S21 review, S09 reviews).
 *
 *   npx tsx scripts/shop/dev-deliver-order.ts            # report only
 *   npx tsx scripts/shop/dev-deliver-order.ts --apply    # write
 *
 * Same transitions and stamps as the staff screen uses, so the order history stays realistic.
 */
import { prisma, disconnectPrisma } from '../../src/compat/legacy-prisma.js';

const apply = process.argv.includes('--apply');

const STAMP: Record<string, string> = {
  CONFIRMED: 'confirmedAt',
  PACKING: 'packingAt',
  ON_THE_WAY: 'onTheWayAt',
  DELIVERED: 'deliveredAt',
};

const NEXT: Record<string, string> = {
  PLACED: 'CONFIRMED',
  CONFIRMED: 'PACKING',
  PACKING: 'ON_THE_WAY',
  ON_THE_WAY: 'DELIVERED',
};

async function main() {
  const order = await prisma.shopOrder.findFirst({
    orderBy: { placedAt: 'desc' },
    select: {
      id: true,
      orderNo: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      totalBdt: true,
      userId: true,
      _count: { select: { items: true } },
    },
  });
  if (!order) {
    console.log('No shop order found.');
    return;
  }
  console.log(`${order.orderNo} status=${order.status} payment=${order.paymentStatus} items=${order._count.items}`);

  const path: string[] = [];
  let cursor = order.status;
  while (NEXT[cursor]) {
    cursor = NEXT[cursor];
    path.push(cursor);
  }
  if (!apply) {
    console.log(`Would walk: ${order.status} -> ${path.join(' -> ')} and mark paid. Re-run with --apply.`);
    return;
  }

  const now = new Date();
  for (const status of path) {
    await prisma.$transaction(async (tx) => {
      await tx.shopOrder.update({
        where: { id: order.id },
        data: { status, [STAMP[status]]: now },
      });
      await tx.shopOrderEvent.create({
        data: { orderId: order.id, status, note: 'dev helper', actorKind: 'STAFF' },
      });
    });
    console.log(`now ${status}`);
  }

  if (order.paymentStatus !== 'PAID') {
    await prisma.$transaction(async (tx) => {
      await tx.shopOrder.update({ where: { id: order.id }, data: { paymentStatus: 'PAID' } });
      await tx.shopOrderEvent.create({
        data: { orderId: order.id, status: 'PAYMENT_PAID', note: order.paymentMethod, actorKind: 'SYSTEM' },
      });
    });
    console.log('payment now PAID');
  }

  const after = await prisma.shopOrder.findUnique({
    where: { id: order.id },
    select: { status: true, paymentStatus: true, deliveredAt: true },
  });
  console.log(`done: ${after?.status} / ${after?.paymentStatus} deliveredAt=${after?.deliveredAt?.toISOString() ?? '-'}`);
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
