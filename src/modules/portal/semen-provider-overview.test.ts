/** The provider register's totals: they must equal the ledger, and one provider must never show another's straws. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';

import { openPortalTestDb, resetPortalTables, seedCompanyPortal, type SeededCompany } from './semen-portal.harness.js';
import { providerDetail, providerOverview } from './semen-provider-overview.service.js';

let prisma: PrismaClient;
let brac: SeededCompany;
let aci: SeededCompany;

beforeAll(async () => {
  prisma = openPortalTestDb();
  await resetPortalTables(prisma);
  ({ brac, aci } = await seedCompanyPortal(prisma));
}, 120_000);

afterAll(async () => {
  await resetPortalTables(prisma);
  await prisma.$disconnect();
}, 60_000);

const total = (rows: number[]): number => rows.reduce((sum, value) => sum + value, 0);

describe('semen provider overview', () => {
  it('reports each provider with its own company, bulls and central stock', async () => {
    const { providers } = await providerOverview();
    for (const company of [brac, aci]) {
      const row = providers.find((provider) => provider.id === company.semenProviderId);
      const [bulls, ledger] = await Promise.all([
        prisma.semenBull.count({ where: { semenProviderId: company.semenProviderId } }),
        prisma.companyBatchStock.aggregate({
          where: { batch: { semenProviderId: company.semenProviderId } },
          _sum: { balance: true },
        }),
      ]);
      expect(row?.organization?.id).toBe(company.organizationId);
      expect(row?.bulls.total).toBe(bulls);
      expect(row?.central).toBe(ledger._sum.balance ?? 0);
    }
  });

  it('lists batches that add up to the provider total, and nobody else’s', async () => {
    const result = await providerDetail(brac.semenProviderId);
    if (!result.ok) throw new Error(result.code);
    const { provider, batches, bulls, technicians } = result.value;
    expect(total(batches.map((batch) => batch.central))).toBe(provider.central);
    expect(total(batches.map((batch) => batch.inField))).toBe(provider.inField);
    expect(total(technicians.map((technician) => technician.onHand))).toBe(provider.inField);
    expect(batches.map((batch) => batch.batchId)).not.toContain(aci.batchIds.first);
    expect(bulls.map((bull) => bull.bullId)).not.toContain(aci.bullIds.first);
  });

  it('answers 404 for a provider that does not exist', async () => {
    expect(await providerDetail('nope')).toMatchObject({ ok: false, status: 404 });
  });
});
