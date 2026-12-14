/**
 * The farm's feed store — pure rules, no storage.
 *  • what a stock movement does (buy / use / waste / count) and whether it is allowed,
 *  • the herd's daily need per feed, taken from the animals' ACTIVE rations,
 *  • the dashboard: days left, run-out date, what to buy within a horizon and what it costs, cost and spend figures.
 * Dates are plain `YYYY-MM-DD` strings (the farm's calendar day), so nothing here depends on a time zone.
 */

export type LedgerKind = 'OPENING' | 'PURCHASE' | 'USE' | 'WASTE' | 'ADJUST';
export const LEDGER_KINDS: readonly LedgerKind[] = ['OPENING', 'PURCHASE', 'USE', 'WASTE', 'ADJUST'];

export const MAX_QTY_KG = 1_000_000;
export const DEFAULT_REORDER_DAYS = 5;
export const HORIZON_DAYS = [7, 14, 30] as const;

const r1 = (n: number): number => Math.round(n * 10) / 10;
const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------- one stock movement

export interface LedgerInput {
  kind: LedgerKind;
  /** kg moved (PURCHASE / OPENING / USE / WASTE). */
  qtyKg?: number | undefined;
  /** ADJUST: the kg actually counted in the store now. */
  countedKg?: number | undefined;
  unitPriceTk?: number | undefined;
  totalTk?: number | undefined;
}

export type LedgerEntryResult =
  | { ok: true; deltaKg: number; unitPriceTk: number | null; totalTk: number | null }
  | { ok: false; code: 'INVALID_QUANTITY' | 'INSUFFICIENT_STOCK' | 'NO_CHANGE' | 'INVALID_PRICE'; messageBn: string };

const bn = (n: number): string => String(r1(n)).replace(/\d/g, (c) => '০১২৩৪৫৬৭৮৯'.charAt(Number(c)));
const validQty = (q: number | undefined): q is number => q !== undefined && Number.isFinite(q) && q > 0 && q <= MAX_QTY_KG;
const validMoney = (v: number | undefined): boolean => v === undefined || (Number.isFinite(v) && v >= 0 && v <= 100_000_000);

/** What a movement does to the stock. Never lets a stock go below zero. */
export function buildLedgerEntry(input: LedgerInput, onHandKg: number): LedgerEntryResult {
  const bad = (code: 'INVALID_QUANTITY' | 'INSUFFICIENT_STOCK' | 'NO_CHANGE' | 'INVALID_PRICE', messageBn: string): LedgerEntryResult => ({ ok: false, code, messageBn });
  if (!validMoney(input.unitPriceTk) || !validMoney(input.totalTk)) return bad('INVALID_PRICE', 'দাম সঠিক নয়।');
  switch (input.kind) {
    case 'ADJUST': {
      const c = input.countedKg;
      if (c === undefined || !Number.isFinite(c) || c < 0 || c > MAX_QTY_KG) return bad('INVALID_QUANTITY', 'গুনে পাওয়া পরিমাণ (কেজি) সঠিক নয়।');
      const delta = r3(c - onHandKg);
      if (delta === 0) return bad('NO_CHANGE', 'মজুত আগের মতোই আছে — কিছু বদলায়নি।');
      return { ok: true, deltaKg: delta, unitPriceTk: null, totalTk: null };
    }
    case 'USE':
    case 'WASTE': {
      if (!validQty(input.qtyKg)) return bad('INVALID_QUANTITY', 'কেজির পরিমাণ সঠিক নয়।');
      if (input.qtyKg > onHandKg + 1e-9) return bad('INSUFFICIENT_STOCK', `মজুতে মাত্র ${bn(onHandKg)} কেজি আছে — এর বেশি বাদ দেওয়া যাবে না।`);
      return { ok: true, deltaKg: r3(-input.qtyKg), unitPriceTk: null, totalTk: null };
    }
    case 'PURCHASE':
    case 'OPENING': {
      if (!validQty(input.qtyKg)) return bad('INVALID_QUANTITY', 'কেজির পরিমাণ সঠিক নয়।');
      const q = input.qtyKg;
      let unit = input.unitPriceTk ?? null;
      let total = input.totalTk ?? null;
      if (total === null && unit !== null) total = r2(unit * q);
      else if (unit === null && total !== null) unit = r2(total / q);
      return { ok: true, deltaKg: r3(q), unitPriceTk: unit, totalTk: total };
    }
    default:
      return bad('INVALID_QUANTITY', 'ধরন সঠিক নয়।');
  }
}

// ---------------------------------------------------------------- the herd's daily need

export interface PlanRation {
  animalId: string;
  costBdtPerDay: number;
  lines: { code: string; nameBn: string; asFedKg: number }[];
}

export interface DailyNeed {
  code: string;
  nameBn: string;
  kgPerDay: number;
  animals: number;
}

/** kg per day of each feed across all animals that have an ACTIVE ration. */
export function dailyNeeds(plans: readonly PlanRation[]): Map<string, DailyNeed> {
  const out = new Map<string, DailyNeed & { ids: Set<string> }>();
  for (const p of plans) {
    for (const l of p.lines) {
      if (!(l.asFedKg > 0) || !l.code) continue;
      const cur = out.get(l.code) ?? { code: l.code, nameBn: l.nameBn, kgPerDay: 0, animals: 0, ids: new Set<string>() };
      cur.kgPerDay += l.asFedKg;
      cur.ids.add(p.animalId);
      cur.animals = cur.ids.size;
      out.set(l.code, cur);
    }
  }
  return new Map([...out].map(([k, v]) => [k, { code: v.code, nameBn: v.nameBn, kgPerDay: r3(v.kgPerDay), animals: v.animals }]));
}

// ---------------------------------------------------------------- dates

const MS_DAY = 86_400_000;
export const isIsoDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
export const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * MS_DAY).toISOString().slice(0, 10);

// ---------------------------------------------------------------- the dashboard

export interface StockRow {
  feedCode: string;
  nameBn: string;
  klass: string | null;
  priceTkPerKg: number | null;
  onHandKg: number;
  reorderDays: number;
  bagKg: number | null;
  isActive: boolean;
}

export interface LedgerFact {
  feedCode: string;
  kind: LedgerKind;
  deltaKg: number;
  totalTk: number | null;
  occurredOn: string;
}

/** OK = enough · SOON = runs out inside the horizon · LOW = below the re-order level (buy now) · OUT = none left · UNUSED = no ration uses it. */
export type StockStatus = 'OK' | 'SOON' | 'LOW' | 'OUT' | 'UNUSED';

export interface StoreItem {
  code: string;
  nameBn: string;
  klass: string | null;
  /** false = a ration needs this feed but it is not in the store yet (stock 0). */
  inStore: boolean;
  onHandKg: number;
  priceTkPerKg: number | null;
  /** FARMER = his own price · MARKET = the approved market price · NONE. */
  priceSource: 'FARMER' | 'MARKET' | 'NONE';
  reorderDays: number;
  bagKg: number | null;
  dailyNeedKg: number;
  animals: number;
  daysLeft: number | null;
  runOutOn: string | null;
  status: StockStatus;
  stockValueTk: number | null;
  dailyCostTk: number | null;
  needHorizonKg: number;
  buyKg: number;
  buyBags: number | null;
  buyCostTk: number | null;
  spend30Tk: number;
  bought30Kg: number;
  used30Kg: number;
  avgPaidTkPerKg: number | null;
}

export interface ShoppingLine {
  code: string;
  nameBn: string;
  buyKg: number;
  buyBags: number | null;
  estCostTk: number | null;
  daysLeft: number | null;
  buyBy: string;
  urgent: boolean;
}

export interface StoreSummary {
  today: string;
  horizonDays: number;
  items: StoreItem[];
  shopping: ShoppingLine[];
  totals: {
    animalsOnRation: number;
    dailyCostTk: number;
    unpricedFeeds: number;
    monthCostEstimateTk: number;
    stockValueTk: number;
    spend30Tk: number;
    shoppingCostTk: number;
    outCount: number;
    lowCount: number;
    /** days until the FIRST needed feed runs out (null when nothing is needed). */
    coverageDays: number | null;
    coverageFeedBn: string | null;
  };
}

export interface SummaryInput {
  today: string;
  horizonDays: number;
  stock: readonly StockRow[];
  plans: readonly PlanRation[];
  ledger: readonly LedgerFact[];
  /** approved market price per kg by code — used only when the farmer set no price. */
  marketPrices?: Readonly<Record<string, number>>;
  /** feeds of the farm's own list that are not in the store yet (shown with stock 0). */
  listed?: readonly { code: string; nameBn: string; klass?: string | null }[];
}

const statusOf = (need: number, onHand: number, daysLeft: number | null, reorderDays: number, horizon: number): StockStatus => {
  if (need <= 0) return 'UNUSED';
  if (onHand <= 0 || daysLeft === null || daysLeft < 1) return 'OUT';
  if (daysLeft < reorderDays) return 'LOW';
  if (daysLeft < horizon) return 'SOON';
  return 'OK';
};

export function buildStoreSummary(input: SummaryInput): StoreSummary {
  const { today, horizonDays } = input;
  const needs = dailyNeeds(input.plans);
  const since30 = addDays(today, -30);
  const rows = new Map<string, { stock?: StockRow; name: string; klass: string | null }>();
  for (const s of input.stock) if (s.isActive) rows.set(s.feedCode, { stock: s, name: s.nameBn, klass: s.klass });
  for (const l of input.listed ?? []) if (!rows.has(l.code)) rows.set(l.code, { name: l.nameBn, klass: l.klass ?? null });
  for (const n of needs.values()) if (!rows.has(n.code)) rows.set(n.code, { name: n.nameBn, klass: null });

  const items: StoreItem[] = [];
  for (const [code, r] of rows) {
    const need = needs.get(code);
    const dailyNeedKg = need?.kgPerDay ?? 0;
    const onHandKg = r.stock ? Math.max(0, r.stock.onHandKg) : 0;
    const farmerPrice = r.stock?.priceTkPerKg ?? null;
    const market = input.marketPrices?.[code];
    const price = farmerPrice !== null && farmerPrice > 0 ? farmerPrice : market !== undefined && market > 0 ? market : null;
    const priceSource: StoreItem['priceSource'] = farmerPrice !== null && farmerPrice > 0 ? 'FARMER' : price !== null ? 'MARKET' : 'NONE';
    const reorderDays = r.stock?.reorderDays ?? DEFAULT_REORDER_DAYS;
    const daysLeft = dailyNeedKg > 0 ? r2(onHandKg / dailyNeedKg) : null;
    const status = statusOf(dailyNeedKg, onHandKg, daysLeft, reorderDays, horizonDays);
    const needHorizonKg = r2(dailyNeedKg * horizonDays);
    const bagKg = r.stock?.bagKg ?? null;
    let buyKg = r2(Math.max(0, needHorizonKg - onHandKg));
    let buyBags: number | null = null;
    if (buyKg > 0 && bagKg !== null && bagKg > 0) {
      buyBags = Math.ceil(buyKg / bagKg - 1e-9);
      buyKg = r2(buyBags * bagKg);
    }
    let spend30 = 0;
    let bought30 = 0;
    let used30 = 0;
    let paidKg = 0;
    let paidTk = 0;
    for (const f of input.ledger) {
      if (f.feedCode !== code || f.occurredOn <= since30 || f.occurredOn > today) continue;
      if (f.kind === 'PURCHASE') {
        bought30 += f.deltaKg;
        if (f.totalTk !== null) {
          spend30 += f.totalTk;
          paidKg += f.deltaKg;
          paidTk += f.totalTk;
        }
      } else if (f.kind === 'USE') used30 += -f.deltaKg;
    }
    items.push({
      code,
      nameBn: r.name,
      klass: r.klass,
      inStore: r.stock !== undefined,
      onHandKg: r2(onHandKg),
      priceTkPerKg: price,
      priceSource,
      reorderDays,
      bagKg,
      dailyNeedKg,
      animals: need?.animals ?? 0,
      daysLeft,
      runOutOn: daysLeft === null ? null : addDays(today, Math.floor(daysLeft)),
      status,
      stockValueTk: price === null ? null : r2(onHandKg * price),
      dailyCostTk: price === null || dailyNeedKg <= 0 ? null : r2(dailyNeedKg * price),
      needHorizonKg,
      buyKg,
      buyBags,
      buyCostTk: price === null || buyKg <= 0 ? null : r2(buyKg * price),
      spend30Tk: r2(spend30),
      bought30Kg: r2(bought30),
      used30Kg: r2(used30),
      avgPaidTkPerKg: paidKg > 0 ? r2(paidTk / paidKg) : null,
    });
  }
  const rank: Record<StockStatus, number> = { OUT: 0, LOW: 1, SOON: 2, OK: 3, UNUSED: 4 };
  items.sort((a, b) => rank[a.status] - rank[b.status] || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.nameBn.localeCompare(b.nameBn, 'bn'));

  const shopping: ShoppingLine[] = items
    .filter((i) => i.buyKg > 0)
    .map((i) => {
      const lastDay = i.runOutOn === null ? today : addDays(i.runOutOn, -1);
      return {
        code: i.code,
        nameBn: i.nameBn,
        buyKg: i.buyKg,
        buyBags: i.buyBags,
        estCostTk: i.buyCostTk,
        daysLeft: i.daysLeft,
        buyBy: lastDay < today ? today : lastDay,
        urgent: i.status === 'OUT' || i.status === 'LOW',
      };
    })
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.buyBy.localeCompare(b.buyBy));

  const needed = items.filter((i) => i.dailyNeedKg > 0);
  const first = needed.length > 0 ? needed.reduce((m, i) => ((i.daysLeft ?? 0) < (m.daysLeft ?? 0) ? i : m)) : null;
  const dailyCostTk = r2(needed.reduce((s, i) => s + (i.dailyCostTk ?? 0), 0));
  return {
    today,
    horizonDays,
    items,
    shopping,
    totals: {
      animalsOnRation: new Set(input.plans.map((p) => p.animalId)).size,
      dailyCostTk,
      unpricedFeeds: needed.filter((i) => i.priceTkPerKg === null).length,
      monthCostEstimateTk: r2(dailyCostTk * 30),
      stockValueTk: r2(items.reduce((s, i) => s + (i.stockValueTk ?? 0), 0)),
      spend30Tk: r2(items.reduce((s, i) => s + i.spend30Tk, 0)),
      shoppingCostTk: r2(shopping.reduce((s, l) => s + (l.estCostTk ?? 0), 0)),
      outCount: items.filter((i) => i.status === 'OUT').length,
      lowCount: items.filter((i) => i.status === 'LOW').length,
      coverageDays: first ? Math.max(0, Math.floor(first.daysLeft ?? 0)) : null,
      coverageFeedBn: first ? first.nameBn : null,
    },
  };
}

// ---------------------------------------------------------------- "use today as per ration"

export interface PlannedUse {
  feedCode: string;
  nameBn: string;
  kg: number;
  /** stock was less than the day's need: only what is there is taken out. */
  short: boolean;
  shortKg: number;
  idempotencyKey: string;
}

/** The day's use of every feed with a ration need, limited to what is in stock. One entry per feed per day (idempotent). */
export function planDailyUse(
  needs: ReadonlyMap<string, DailyNeed>,
  onHand: ReadonlyMap<string, number>,
  date: string,
  alreadyUsed: ReadonlySet<string> = new Set(),
): PlannedUse[] {
  const out: PlannedUse[] = [];
  for (const n of needs.values()) {
    if (alreadyUsed.has(n.code)) continue;
    const have = Math.max(0, onHand.get(n.code) ?? 0);
    const kg = r3(Math.min(n.kgPerDay, have));
    out.push({ feedCode: n.code, nameBn: n.nameBn, kg, short: kg + 1e-9 < n.kgPerDay, shortKg: r3(Math.max(0, n.kgPerDay - kg)), idempotencyKey: `auto:${date}:${n.code}` });
  }
  return out.filter((p) => p.kg > 0 || p.short);
}
