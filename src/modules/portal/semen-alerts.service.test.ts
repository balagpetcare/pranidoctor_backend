/**
 * The stock alert sweep: three conditions, deterministic keys, and a repeat run that changes nothing.
 *
 * The guarantee being checked is idempotency — a sweep that runs every few minutes all day must leave one alert per
 * condition, not one per run — plus the tenant boundary: a stock row is only an alert candidate when the batch's
 * provider is the company's own provider, so a stray row pointing at another company's batch stays silent.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';
import { SemenStockAlertKind, SemenStockAlertState } from '../../generated/prisma/index.js';

import { acknowledgeAlert, listAlerts, sweepAlerts } from './semen-alerts.service.js';
import { scopedSemen, type SemenScope } from './semen-scope.js';
import {
  actorFor,
  openPortalTestDb,
  resetPortalTables,
  seedCompanyPortal,
  type SeededCompany,
} from './semen-portal.harness.js';

let prisma: PrismaClient;
let brac: SeededCompany;
let aci: SeededCompany;
let scope: SemenScope;

const days = (n: number): Date => new Date(Date.now() + n * 86_400_000);
const month = new Date().toISOString().slice(0, 7);

beforeAll(async () => {
  prisma = openPortalTestDb();
  await resetPortalTables(prisma);
  ({ brac, aci } = await seedCompanyPortal(prisma));
  const resolved = scopedSemen(actorFor(brac));
  if (!resolved.ok) throw new Error(`could not scope the fixture company: ${resolved.code}`);
  scope = resolved.scope;
}, 120_000);

afterAll(async () => {
  await resetPortalTables(prisma);
  await prisma.$disconnect();
}, 60_000);

let seq = 0;
/** A fresh batch plus a stock row, so every test owns the only rows it asserts about. */
async function batchWithStock(
  balance: number,
  options: { expiresInDays?: number; providerId?: string } = {},
): Promise<string> {
  seq += 1;
  const batch = await prisma.semenBatch.create({
    data: {
      semenProviderId: options.providerId ?? brac.semenProviderId,
      batchNo: `ALERT-${seq}`,
      strawsTotal: 200,
      status: 'APPROVED',
      origin: 'COMPANY',
      ...(options.expiresInDays === undefined ? {} : { expiresOn: days(options.expiresInDays) }),
    },
    select: { id: true },
  });
  await prisma.companyBatchStock.create({
    data: { organizationId: brac.organizationId, batchId: batch.id, balance },
  });
  return batch.id;
}

const keys = async (): Promise<string[]> =>
  (
    await prisma.semenStockAlert.findMany({
      where: { organizationId: brac.organizationId },
      select: { dedupeKey: true },
    })
  ).map((a) => a.dedupeKey);

describe('sweepAlerts', () => {
  it('raises a low-stock alert once and reuses it on every later sweep', async () => {
    const batchId = await batchWithStock(40);
    const first = await sweepAlerts(scope);
    expect(first.lowStock).toBeGreaterThanOrEqual(1);
    expect(first.created).toBeGreaterThanOrEqual(1);

    const key = `company-low:${brac.organizationId}:${batchId}:warn`;
    const row = await prisma.semenStockAlert.findUnique({ where: { dedupeKey: key } });
    expect(row).toMatchObject({
      kind: SemenStockAlertKind.COMPANY_BATCH_LOW,
      state: SemenStockAlertState.OPEN,
      organizationId: brac.organizationId,
    });
    expect(row?.subject).toContain('ALERT-');

    const before = await prisma.semenStockAlert.count({ where: { organizationId: brac.organizationId } });
    const second = await sweepAlerts(scope);
    const after = await prisma.semenStockAlert.count({ where: { organizationId: brac.organizationId } });
    expect(after).toBe(before);
    expect(second.created).toBe(0);
    expect(second.reused).toBe(second.lowStock + second.expiring + second.demand);

    const third = await sweepAlerts(scope);
    expect(third.created).toBe(0);
  });

  it('shouts louder — a separate key — when the shelf is down to half the threshold', async () => {
    const batchId = await batchWithStock(10);
    await sweepAlerts(scope);
    const all = await keys();
    expect(all).toContain(`company-low:${brac.organizationId}:${batchId}:critical`);
    expect(all).not.toContain(`company-low:${brac.organizationId}:${batchId}:warn`);
  });

  it('raises an expiry alert for stock that runs out inside the window', async () => {
    const batchId = await batchWithStock(120, { expiresInDays: 10 });
    const r = await sweepAlerts(scope);
    expect(r.expiring).toBeGreaterThanOrEqual(1);
    const expiry = `company-expiry:${brac.organizationId}:${batchId}:${days(10).toISOString().slice(0, 10)}`;
    expect(await keys()).toContain(expiry);
    const again = await sweepAlerts(scope);
    expect(again.created).toBe(0);
  });

  it('stays quiet about healthy stock that is nowhere near expiry', async () => {
    const batchId = await batchWithStock(500, { expiresInDays: 300 });
    await sweepAlerts(scope);
    const all = await keys();
    expect(all.some((k) => k.includes(batchId))).toBe(false);
  });

  it('stays quiet about an empty shelf — nothing to run out of', async () => {
    const batchId = await batchWithStock(0, { expiresInDays: 5 });
    await sweepAlerts(scope);
    const all = await keys();
    expect(all.some((k) => k.includes(batchId))).toBe(false);
  });

  it('ignores a stock row whose batch belongs to another provider', async () => {
    const foreignBatch = await batchWithStock(15, { providerId: aci.semenProviderId, expiresInDays: 10 });
    await sweepAlerts(scope);
    const all = await keys();
    expect(all.some((k) => k.includes(foreignBatch))).toBe(false);
    // And nothing was attributed to the other company either.
    const aciAlerts = await prisma.semenStockAlert.count({
      where: { organizationId: aci.organizationId, dedupeKey: { contains: foreignBatch } },
    });
    expect(aciAlerts).toBe(0);
  });

  it('needs five upazilas before it calls demand a signal', async () => {
    const keysBefore = await keys();
    const demandKey = `company-demand:${brac.organizationId}:${month}`;
    expect(keysBefore).not.toContain(demandKey);

    const row = (upazilaKey: string) => ({
      periodMonth: month,
      upazilaKey,
      breedKey: 'FRIESIAN',
      providerId: brac.semenProviderId,
      bullId: brac.bullIds.first,
      verifiedServiceCount: 2,
      pendingServiceCount: 0,
      confirmedPregnancyCount: 0,
      notPregnantCount: 0,
      unknownResultCount: 0,
    });
    await prisma.aggSemenUsage.createMany({
      data: ['Savar', 'Ashulia', 'Dhamrai', 'Keraniganj'].map(row),
    });
    expect((await sweepAlerts(scope)).demand).toBe(0);
    expect(await keys()).not.toContain(demandKey);

    await prisma.aggSemenUsage.create({ data: row('Nawabganj') });
    const r = await sweepAlerts(scope);
    expect(r.demand).toBe(1);
    expect(await keys()).toContain(demandKey);
    expect((await sweepAlerts(scope)).demand).toBe(1);
    const count = await prisma.semenStockAlert.count({ where: { dedupeKey: demandKey } });
    expect(count).toBe(1);
  });
});

describe('alert list and acknowledgement', () => {
  it('lists only its own company’s alerts', async () => {
    const r = await listAlerts(scope);
    if (!r.ok) throw new Error('listAlerts failed');
    expect(r.value.items.every((a) => a.alertId !== aci.alertId)).toBe(true);
    const payload = JSON.stringify(r.value);
    expect(payload).not.toContain(aci.alertId);
    expect(payload).not.toContain(aci.organizationId);
  });

  it('treats another company’s alert as missing, not forbidden', async () => {
    const r = await acknowledgeAlert(scope, aci.alertId);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(404);
    const untouched = await prisma.semenStockAlert.findUnique({
      where: { id: aci.alertId },
      select: { state: true },
    });
    expect(untouched?.state).toBe(SemenStockAlertState.OPEN);
  });

  it('acknowledges once and is idempotent on a second press', async () => {
    const first = await acknowledgeAlert(scope, brac.alertId);
    if (!first.ok) throw new Error(`acknowledge failed: ${first.code}`);
    expect(first.value.state).toBe(SemenStockAlertState.ACKNOWLEDGED);

    const second = await acknowledgeAlert(scope, brac.alertId);
    if (!second.ok) throw new Error(`acknowledge failed: ${second.code}`);
    expect(second.value.state).toBe(SemenStockAlertState.ACKNOWLEDGED);

    const row = await prisma.semenStockAlert.findUnique({
      where: { id: brac.alertId },
      select: { resolvedAt: true },
    });
    expect(row?.resolvedAt).not.toBeNull();
  });
});
