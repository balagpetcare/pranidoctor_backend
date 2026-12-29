/**
 * Live and aggregate semen usage — what a company is shown, and what it is never shown.
 *
 * The two datasets answer different questions and are kept apart on purpose:
 *   - `liveUsage` is row-level, and the row-level permission is the **active technician link**: a service performed
 *     with this provider's semen by a technician the company is linked to. It carries no farmer identity at all.
 *   - `aggregateUsage` is the existing MIN_CELL aggregate, every technician, no individual row.
 *
 * Isolation is asserted against the other fixture company's real ids: if aci's bull, batch, provider or record ever
 * reaches a brac response, this file fails.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { PrismaClient } from '../../generated/prisma/index.js';
import { CompanyLinkStatus } from '../../generated/prisma/index.js';

import { aggregateUsage, LIVE_USAGE_MAX_DAYS, liveUsage } from './semen-usage.service.js';
import { scopedSemen, type SemenScope } from './semen-scope.js';
import {
  actorFor,
  foreignIds,
  openPortalTestDb,
  resetPortalTables,
  seedCompanyPortal,
  type SeededCompany,
} from './semen-portal.harness.js';

let prisma: PrismaClient;
let brac: SeededCompany;
let aci: SeededCompany;
let scope: SemenScope;

beforeAll(async () => {
  prisma = openPortalTestDb();
  await resetPortalTables(prisma);
  ({ brac, aci } = await seedCompanyPortal(prisma));
  const resolved = scopedSemen(actorFor(brac));
  if (!resolved.ok) throw new Error(`could not scope the fixture company: ${resolved.code}`);
  scope = resolved.scope;
  // The harness seeds the record without a bull, so the code resolution has something real to resolve.
  const seeded = await prisma.aiServiceRecord.findFirst({
    where: { semenProviderId: brac.semenProviderId },
    select: { id: true },
  });
  if (!seeded) throw new Error('fixture record missing');
  await prisma.aiServiceRecord.update({
    where: { id: seeded.id },
    data: { semenBullId: brac.bullIds.first, breedOrSemenType: 'FRIESIAN' },
  });
}, 120_000);

afterAll(async () => {
  await resetPortalTables(prisma);
  await prisma.$disconnect();
}, 60_000);

describe('live usage rows', () => {
  it('shows the linked technician service with bull code, batch and straws', async () => {
    const r = await liveUsage(scope);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.rows).toHaveLength(1);
    expect(r.value.rows[0]).toMatchObject({
      bullCode: 'BRAC-T-BULL-1',
      batchNo: 'BRAC-T-BATCH-1',
      breed: 'FRIESIAN',
      straws: 2,
      upazila: 'Savar',
      technicianName: 'BRAC-T technician',
      pregnancy: 'UNKNOWN',
    });
    expect(r.value.total).toBe(1);
    expect(r.value.truncated).toBe(false);
  });

  it('carries no farmer identity — not in the row, not in the payload', async () => {
    const r = await liveUsage(scope);
    if (!r.ok) throw new Error('live usage failed');
    const row = r.value.rows[0]!;
    const keys = Object.keys(row).sort();
    expect(keys).toEqual(
      ['batchNo', 'breed', 'bullCode', 'pregnancy', 'serviceDate', 'straws', 'technicianName', 'upazila'].sort(),
    );
    // The seeded record belongs to the owner user (the harness has no separate farmer), so that id is the stand-in
    // for anything farmer-identifying: it must not appear anywhere in the payload.
    expect(JSON.stringify(r.value)).not.toContain(brac.ownerUserId);
  });

  it('drops every row whose technician link is no longer active', async () => {
    await prisma.companyTechnicianLink.update({
      where: { id: brac.linkIds.active },
      data: { status: CompanyLinkStatus.ENDED, endedAt: new Date() },
    });
    const closed = await liveUsage(scope);
    if (!closed.ok) throw new Error('live usage failed');
    expect(closed.value.rows).toHaveLength(0);
    expect(closed.value.total).toBe(0);

    await prisma.companyTechnicianLink.update({
      where: { id: brac.linkIds.active },
      data: { status: CompanyLinkStatus.ACTIVE, endedAt: null },
    });
    const reopened = await liveUsage(scope);
    if (!reopened.ok) throw new Error('live usage failed');
    expect(reopened.value.rows).toHaveLength(1);
  });

  it('never returns the other company’s record, bull, batch or provider', async () => {
    const r = await liveUsage(scope);
    if (!r.ok) throw new Error('live usage failed');
    const payload = JSON.stringify(r.value);
    for (const id of foreignIds(aci)) {
      expect(payload).not.toContain(id);
    }
    expect(payload).not.toContain('ACI-T');
    // aci has the same one-record fixture; a leaked join would push this to 2.
    expect(r.value.total).toBe(1);
  });

  it('bounded window: an older `from` is clamped to the maximum span', async () => {
    const from = new Date(Date.now() - 400 * 86_400_000).toISOString();
    const r = await liveUsage(scope, { from });
    if (!r.ok) throw new Error('live usage failed');
    const span = new Date(r.value.to).getTime() - new Date(r.value.from).getTime();
    expect(Math.round(span / 86_400_000)).toBe(LIVE_USAGE_MAX_DAYS);
  });

  it('rejects a date it cannot parse', async () => {
    const r = await liveUsage(scope, { from: 'not-a-date' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(422);
    expect(r.code).toBe('INVALID_DATE');
  });
});

describe('aggregate usage', () => {
  const month = '2099-01';
  const aciMonth = '2099-02';

  beforeAll(async () => {
    await prisma.aggSemenUsage.createMany({
      data: [
        { periodMonth: month, upazilaKey: 'Savar', breedKey: 'FRIESIAN', providerId: brac.semenProviderId, bullId: brac.bullIds.first, verifiedServiceCount: 3, pendingServiceCount: 0, confirmedPregnancyCount: 1, notPregnantCount: 1, unknownResultCount: 1 },
        { periodMonth: month, upazilaKey: 'Savar', breedKey: 'SAHIWAL', providerId: brac.semenProviderId, bullId: brac.bullIds.first, verifiedServiceCount: 9, pendingServiceCount: 0, confirmedPregnancyCount: 4, notPregnantCount: 3, unknownResultCount: 2 },
        { periodMonth: month, upazilaKey: 'Savar', breedKey: 'FRIESIAN', providerId: brac.semenProviderId, bullId: brac.bullIds.second, verifiedServiceCount: 12, pendingServiceCount: 0, confirmedPregnancyCount: 5, notPregnantCount: 4, unknownResultCount: 3 },
        { periodMonth: aciMonth, upazilaKey: 'Savar', breedKey: 'FRIESIAN', providerId: aci.semenProviderId, bullId: aci.bullIds.first, verifiedServiceCount: 40, pendingServiceCount: 0, confirmedPregnancyCount: 20, notPregnantCount: 15, unknownResultCount: 5 },
      ],
    });
  });

  it('suppresses a cell below five and hides the smallest visible sibling with it', async () => {
    const r = await aggregateUsage(scope, { month });
    if (!r.ok) throw new Error('aggregate usage failed');
    expect(r.value.rows).toHaveLength(3);
    const byBreed = new Map(r.value.rows.map((row) => [`${row.breedKey}|${row.bullId}`, row]));

    const tiny = byBreed.get(`FRIESIAN|${brac.bullIds.first}`);
    expect(tiny).toMatchObject({ suppressed: true, serviceCount: null });

    // Exactly one hidden cell makes the total recoverable, so the next-smallest published cell goes too — and it is
    // the count of nine, not the twelve.
    expect(byBreed.get(`SAHIWAL|${brac.bullIds.first}`)).toMatchObject({ suppressed: true, serviceCount: null });
    expect(byBreed.get(`FRIESIAN|${brac.bullIds.second}`)).toMatchObject({ suppressed: false, serviceCount: 12 });
    expect(r.value.rows.filter((row) => row.suppressed)).toHaveLength(2);
    expect(r.value.total).toBeNull();
  });

  it('never shows the other provider’s aggregate cells', async () => {
    const r = await aggregateUsage(scope);
    if (!r.ok) throw new Error('aggregate usage failed');
    const payload = JSON.stringify(r.value);
    expect(payload).not.toContain(aci.semenProviderId);
    expect(payload).not.toContain(aci.bullIds.first);
    expect(r.value.rows.some((row) => row.periodMonth === aciMonth)).toBe(false);
    expect(r.value.rows.some((row) => row.serviceCount === 40)).toBe(false);
  });

  it('ignores a month string that is not YYYY-MM rather than querying it', async () => {
    const r = await aggregateUsage(scope, { month: "2099-01'; drop" });
    if (!r.ok) throw new Error('aggregate usage failed');
    expect(r.value.month).toBeNull();
    expect(r.value.rows.length).toBeGreaterThan(0);
  });
});
