/** Lists admin / super-admin / doctor accounts (email + role) so the right email can be used for db:grant:reviewer. Read-only. */
import { loadEnvironment } from '../src/shared/config/load-env.js';

loadEnvironment();

async function main() {
  const { loadConfig, resetConfigCache } = await import('../src/shared/config/config.loader.js');
  const { createLogger } = await import('../src/shared/logger/logger.js');
  const { createPrismaClient, getPrisma, disconnectPrisma } = await import('../src/shared/database/prisma.js');
  resetConfigCache();
  const config = loadConfig();
  createLogger(config);
  createPrismaClient({ config });
  const rows = await getPrisma().user.findMany({
    where: { role: { in: ['SUPER_ADMIN', 'ADMIN', 'DOCTOR'] } },
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    select: { email: true, role: true, status: true, phone: true },
    take: 100,
  });
  for (const r of rows) console.log(`${r.role.padEnd(12)} ${r.status.padEnd(10)} ${r.email}${r.phone ? '  ' + r.phone : ''}`);
  console.log(`total: ${rows.length}`);
  await disconnectPrisma();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
