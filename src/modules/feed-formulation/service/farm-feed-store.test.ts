import { describe, expect, it } from 'vitest';
import { buildLedgerEntry, buildStoreSummary, dailyNeeds, planDailyUse, addDays, type PlanRation, type StockRow } from './farm-feed-store.js';

const plans: PlanRation[] = [
  { animalId: 'a1', costBdtPerDay: 300, lines: [{ code: 'BD_GRASS', nameBn: 'ঘাস', asFedKg: 20 }, { code: 'BD_BRAN', nameBn: 'ভুসি', asFedKg: 3 }] },
  { animalId: 'a2', costBdtPerDay: 200, lines: [{ code: 'BD_GRASS', nameBn: 'ঘাস', asFedKg: 10 }] },
];
const row = (o: Partial<StockRow> & { feedCode: string }): StockRow => ({ nameBn: o.feedCode, klass: null, priceTkPerKg: null, onHandKg: 0, reorderDays: 5, bagKg: null, isActive: true, ...o });

describe('ledger entries', () => {
  it('purchase computes the total from unit price', () => {
    const r = buildLedgerEntry({ kind: 'PURCHASE', qtyKg: 50, unitPriceTk: 40 }, 0);
    expect(r).toEqual({ ok: true, deltaKg: 50, unitPriceTk: 40, totalTk: 2000 });
  });
  it('purchase computes the unit price from the total', () => {
    const r = buildLedgerEntry({ kind: 'PURCHASE', qtyKg: 40, totalTk: 1000 }, 0);
    expect(r.ok && r.unitPriceTk).toBe(25);
  });
  it('use cannot exceed stock', () => {
    const r = buildLedgerEntry({ kind: 'USE', qtyKg: 11 }, 10);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INSUFFICIENT_STOCK');
  });
  it('adjust sets stock to the counted figure', () => {
    const r = buildLedgerEntry({ kind: 'ADJUST', countedKg: 7 }, 10);
    expect(r.ok && r.deltaKg).toBe(-3);
    const same = buildLedgerEntry({ kind: 'ADJUST', countedKg: 10 }, 10);
    expect(same.ok).toBe(false);
  });
  it('rejects bad quantities and prices', () => {
    expect(buildLedgerEntry({ kind: 'PURCHASE', qtyKg: 0 }, 0).ok).toBe(false);
    expect(buildLedgerEntry({ kind: 'PURCHASE', qtyKg: -5 }, 0).ok).toBe(false);
    expect(buildLedgerEntry({ kind: 'PURCHASE', qtyKg: 5, unitPriceTk: -1 }, 0).ok).toBe(false);
    expect(buildLedgerEntry({ kind: 'ADJUST', countedKg: -1 }, 0).ok).toBe(false);
  });
});

describe('daily need', () => {
  it('sums per feed across animals', () => {
    const n = dailyNeeds(plans);
    expect(n.get('BD_GRASS')).toMatchObject({ kgPerDay: 30, animals: 2 });
    expect(n.get('BD_BRAN')).toMatchObject({ kgPerDay: 3, animals: 1 });
  });
});

describe('store summary', () => {
  const base = { today: '2026-12-01', horizonDays: 7, plans, ledger: [] as never[] };
  it('days left, run-out date, status and buy quantity', () => {
    const s = buildStoreSummary({ ...base, stock: [row({ feedCode: 'BD_GRASS', onHandKg: 90, priceTkPerKg: 5 }), row({ feedCode: 'BD_BRAN', onHandKg: 0, priceTkPerKg: 40 })] });
    const grass = s.items.find((i) => i.code === 'BD_GRASS')!;
    expect(grass.daysLeft).toBe(3);
    expect(grass.runOutOn).toBe('2026-12-04');
    expect(grass.status).toBe('LOW');
    expect(grass.buyKg).toBe(120);
    expect(grass.buyCostTk).toBe(600);
    const bran = s.items.find((i) => i.code === 'BD_BRAN')!;
    expect(bran.status).toBe('OUT');
    expect(s.items[0]!.code).toBe('BD_BRAN');
    expect(s.totals.dailyCostTk).toBe(270);
    expect(s.totals.outCount).toBe(1);
    expect(s.totals.coverageDays).toBe(0);
    expect(s.shopping[0]!.urgent).toBe(true);
  });
  it('rounds the purchase up to whole bags', () => {
    const s = buildStoreSummary({ ...base, stock: [row({ feedCode: 'BD_BRAN', onHandKg: 5, priceTkPerKg: 40, bagKg: 25 })] });
    const bran = s.items.find((i) => i.code === 'BD_BRAN')!;
    expect(bran.buyBags).toBe(1);
    expect(bran.buyKg).toBe(25);
  });
  it('uses market price only when the farmer set none', () => {
    const s = buildStoreSummary({ ...base, marketPrices: { BD_BRAN: 38 }, stock: [row({ feedCode: 'BD_GRASS', priceTkPerKg: 6, onHandKg: 300 })] });
    expect(s.items.find((i) => i.code === 'BD_GRASS')!.priceSource).toBe('FARMER');
    expect(s.items.find((i) => i.code === 'BD_BRAN')!.priceSource).toBe('MARKET');
    expect(s.items.find((i) => i.code === 'BD_GRASS')!.status).toBe('OK');
  });
  it('counts 30-day spend and ignores older movements', () => {
    const s = buildStoreSummary({
      ...base,
      stock: [row({ feedCode: 'BD_BRAN', onHandKg: 30, priceTkPerKg: 40 })],
      ledger: [
        { feedCode: 'BD_BRAN', kind: 'PURCHASE', deltaKg: 25, totalTk: 1000, occurredOn: '2026-11-20' },
        { feedCode: 'BD_BRAN', kind: 'PURCHASE', deltaKg: 25, totalTk: 900, occurredOn: '2026-09-01' },
        { feedCode: 'BD_BRAN', kind: 'USE', deltaKg: -3, totalTk: null, occurredOn: '2026-11-30' },
      ],
    });
    const b = s.items.find((i) => i.code === 'BD_BRAN')!;
    expect(b.spend30Tk).toBe(1000);
    expect(b.bought30Kg).toBe(25);
    expect(b.used30Kg).toBe(3);
    expect(b.avgPaidTkPerKg).toBe(40);
  });
  it('a stocked feed no ration uses is UNUSED and never to buy', () => {
    const s = buildStoreSummary({ ...base, stock: [row({ feedCode: 'BD_OIL', onHandKg: 10 })] });
    const o = s.items.find((i) => i.code === 'BD_OIL')!;
    expect(o.status).toBe('UNUSED');
    expect(o.buyKg).toBe(0);
  });
  it('date helper', () => expect(addDays('2026-12-30', 3)).toBe('2027-01-02'));
});

describe('daily use', () => {
  it('takes only what is in stock and flags the shortage', () => {
    const u = planDailyUse(dailyNeeds(plans), new Map([['BD_GRASS', 12], ['BD_BRAN', 5]]), '2026-12-01');
    const g = u.find((x) => x.feedCode === 'BD_GRASS')!;
    expect(g).toMatchObject({ kg: 12, short: true, shortKg: 18 });
    expect(u.find((x) => x.feedCode === 'BD_BRAN')).toMatchObject({ kg: 3, short: false });
  });
  it('skips feeds already recorded for the day', () => {
    const u = planDailyUse(dailyNeeds(plans), new Map([['BD_GRASS', 50]]), '2026-12-01', new Set(['BD_GRASS']));
    expect(u.find((x) => x.feedCode === 'BD_GRASS')).toBeUndefined();
  });
});
