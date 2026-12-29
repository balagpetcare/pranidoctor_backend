// One-off: list a few active customers with their phone and whether they have a wallet.
import { prisma } from '../../src/compat/legacy-prisma.js';

const users = await prisma.user.findMany({
  where: { role: 'CUSTOMER', status: 'ACTIVE' },
  take: 8,
  orderBy: { createdAt: 'desc' },
  select: { id: true, phone: true, email: true, createdAt: true },
});
for (const u of users) console.log(u.id, '|', u.phone ?? '-', '|', u.email ?? '-', '|', u.createdAt.toISOString().slice(0, 10));
console.log('total customers:', await prisma.user.count({ where: { role: 'CUSTOMER', status: 'ACTIVE' } }));
await prisma.$disconnect();
