import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  lotFindMany: vi.fn(),
  issueFindMany: vi.fn(),
  recordFindMany: vi.fn(),
  notificationFindFirst: vi.fn(),
  notificationCreate: vi.fn(),
}));

vi.mock('../../shared/database/prisma.js', () => {
  // `createNotificationForUser` reaches Prisma through the legacy compat client, which builds its own handle from
  // `createPrismaClient`, so both entry points have to hand back the same mocked tables.
  const client = {
    technicianSemenInventory: { findMany: mocks.lotFindMany },
    stockIssue: { findMany: mocks.issueFindMany },
    aiServiceRecord: { findMany: mocks.recordFindMany },
    notification: { findFirst: mocks.notificationFindFirst, create: mocks.notificationCreate },
  };
  return { getPrisma: () => client, createPrismaClient: () => client };
});

import { dispatchTechnicianAlerts } from './technician-alerts.service.js';

/** What a notification row looks like once written, so the dedupe query can be answered from the same array. */
type Written = { userId: string; event: string; refKey: string; refValue: string; title: string; body: string };

let written: Written[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  written = [];
  mocks.lotFindMany.mockResolvedValue([]);
  mocks.issueFindMany.mockResolvedValue([]);
  mocks.recordFindMany.mockResolvedValue([]);
  mocks.notificationCreate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    const meta = data['metadataJson'] as Record<string, unknown>;
    const refKey = ['serviceRequestId', 'recordId', 'lotId', 'animalId'].find((key) => meta[key] != null) ?? '';
    written.push({
      userId: `${data['userId']}`,
      event: `${meta['event']}`,
      refKey,
      refValue: refKey ? `${meta[refKey]}` : '',
      title: `${data['title']}`,
      body: `${data['body']}`,
    });
    return { id: `n${written.length}` };
  });
  // The dedupe query is expressed through prisma's JSON path filters; answering it from `written` is what proves the
  // second sweep is silent rather than merely untested.
  mocks.notificationFindFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
    const userId = `${where['userId']}`;
    const filters = (where['AND'] as { metadataJson: { path: string[]; equals: string } }[]).map((f) => ({
      key: f.metadataJson.path[0]!,
      value: `${f.metadataJson.equals}`,
    }));
    const event = filters.find((f) => f.key === 'event')?.value;
    const ref = filters.find((f) => f.key !== 'event');
    const hit = written.find(
      (row) => row.userId === userId && row.event === event && (!ref || row.refValue === ref.value),
    );
    return hit ? { id: 'n' } : null;
  });
});

const lot = (overrides: Record<string, unknown> = {}) => ({
  id: 'lot-1',
  currentQuantity: 2,
  reservedQuantity: 0,
  minStockAlert: 3,
  batchNumber: 'B-1',
  expiryDate: null,
  semenBatch: null,
  aiTechnicianService: { title: 'ফ্রিজিয়ান সিমেন', aiTechnician: { userId: 'tech-user' } },
  ...overrides,
});

describe('dispatchTechnicianAlerts', () => {
  it('warns about a lot at or below its own threshold, once', async () => {
    mocks.lotFindMany.mockResolvedValue([lot()]);
    const first = await dispatchTechnicianAlerts(new Date('2026-12-23T06:00:00Z'));
    expect(first.lowStock).toBe(1);
    expect(written[0]).toMatchObject({ userId: 'tech-user', event: 'TECH_LOW_STOCK', refKey: 'lotId', refValue: 'lot-1' });

    const second = await dispatchTechnicianAlerts(new Date('2026-12-23T06:15:00Z'));
    expect(second.lowStock).toBe(0);
    expect(written).toHaveLength(1);
  });

  it('says nothing about a lot above its threshold, or one with no threshold at all', async () => {
    mocks.lotFindMany.mockResolvedValue([
      lot({ id: 'lot-1', currentQuantity: 9, minStockAlert: 3 }),
      lot({ id: 'lot-2', currentQuantity: 1, minStockAlert: null }),
      lot({ id: 'lot-3', currentQuantity: 3, reservedQuantity: 1, minStockAlert: 1 }),
    ]);
    const result = await dispatchTechnicianAlerts(new Date('2026-12-23T06:00:00Z'));
    expect(result.lowStock).toBe(0);
    expect(written).toHaveLength(0);
  });

  it('warns about expiry from the batch date when the lot carries none, and says which day', async () => {
    mocks.lotFindMany.mockResolvedValue([
      lot({
        id: 'lot-exp',
        currentQuantity: 4,
        minStockAlert: null,
        expiryDate: null,
        semenBatch: { expiresOn: new Date('2026-12-20T00:00:00Z') },
      }),
    ]);
    const result = await dispatchTechnicianAlerts(new Date('2026-12-23T06:00:00Z'));
    expect(result.expiry).toBe(1);
    expect(written[0]).toMatchObject({ event: 'TECH_EXPIRY', refKey: 'lotId', refValue: 'lot-exp' });
    expect(written[0]!.body).toContain('20/12/2026');
  });

  it('tells the linked technician a delivery is on the way, once per issue', async () => {
    mocks.issueFindMany.mockResolvedValue([
      {
        id: 'issue-1',
        quantityIssued: 10,
        batch: { batchNo: 'B-9' },
        link: { technician: { userId: 'tech-user' }, organization: { name: 'এবিসি সিমেন' } },
      },
    ]);
    expect((await dispatchTechnicianAlerts(new Date('2026-12-23T06:00:00Z'))).deliveryIncoming).toBe(1);
    expect(written[0]).toMatchObject({ event: 'TECH_DELIVERY_INCOMING', userId: 'tech-user' });
    expect(written[0]!.body).toContain('B-9');

    expect((await dispatchTechnicianAlerts(new Date('2026-12-23T06:15:00Z'))).deliveryIncoming).toBe(0);
  });

  it('warns about a pregnancy check that has come due and asks the database to skip checked records', async () => {
    mocks.recordFindMany.mockResolvedValue([
      { id: 'rec-1', pregnancyCheckDate: new Date('2026-12-20'), animalType: 'CATTLE', animal: { name: 'লালী' }, technicianProfile: { userId: 'tech-user' } },
    ]);
    expect((await dispatchTechnicianAlerts(new Date('2026-12-23T06:00:00Z'))).pregnancyCheckDue).toBe(1);
    expect(written[0]).toMatchObject({ event: 'PREGNANCY_CHECK_DUE', refKey: 'recordId', refValue: 'rec-1' });
    const where = mocks.recordFindMany.mock.calls[0]?.[0]?.where;
    expect(where).toMatchObject({ pregnancyChecks: { none: {} } });
    // 23 December in Dhaka is 22 December 18:00 UTC, so a record due on the 23rd is still due.
    expect(where.pregnancyCheckDate.lte).toEqual(new Date('2026-12-22T18:00:00Z'));
  });

  it('keeps going when one sweep fails', async () => {
    mocks.lotFindMany.mockRejectedValue(new Error('connection reset'));
    mocks.recordFindMany.mockResolvedValue([
      { id: 'rec-1', pregnancyCheckDate: new Date('2026-12-20'), animalType: 'CATTLE', animal: null, technicianProfile: { userId: 'tech-user' } },
    ]);
    const result = await dispatchTechnicianAlerts(new Date('2026-12-23T06:00:00Z'));
    expect(result.lowStock).toBe(0);
    expect(result.pregnancyCheckDue).toBe(1);
  });
});
