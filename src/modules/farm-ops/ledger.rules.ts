/**
 * Farm ledger — pure rules and monthly summary.
 * Amounts are taka; quantities of milk are liters. "খরচ ÷ লিটার" is only shown when milk was recorded.
 */
export const INCOME_CATEGORIES = ['MILK_SALE', 'ANIMAL_SALE', 'OTHER_INCOME'] as const;
export const EXPENSE_CATEGORIES = ['FEED', 'MEDICINE', 'VET', 'WAGE', 'UTILITY', 'TRANSPORT', 'REPAIR', 'OTHER_EXPENSE'] as const;
export type Direction = 'INCOME' | 'EXPENSE';

export const CATEGORY_BN: Record<string, string> = {
  MILK_SALE: 'দুধ বিক্রি',
  ANIMAL_SALE: 'পশু বিক্রি',
  OTHER_INCOME: 'অন্য আয়',
  FEED: 'খাদ্য',
  MEDICINE: 'ওষুধ-টিকা',
  VET: 'ডাক্তার',
  WAGE: 'বেতন/মজুরি',
  UTILITY: 'বিদ্যুৎ-পানি',
  TRANSPORT: 'পরিবহন',
  REPAIR: 'মেরামত',
  OTHER_EXPENSE: 'অন্য খরচ',
};

export const directionOf = (category: string): Direction | null =>
  (INCOME_CATEGORIES as readonly string[]).includes(category) ? 'INCOME' : (EXPENSE_CATEGORIES as readonly string[]).includes(category) ? 'EXPENSE' : null;

export const MAX_AMOUNT_TK = 100_000_000;

export interface LedgerInput {
  category: string;
  amountTk?: number | null | undefined;
  quantity?: number | null | undefined;
  unitPriceTk?: number | null | undefined;
}

/**
 * Milk sale: give liters and price per liter and the amount is computed; or give the amount directly.
 * Returns the amount to store (rounded to paisa) or a Bengali error.
 */
export function resolveAmount(i: LedgerInput): { ok: true; amountTk: number } | { ok: false; message: string } {
  if (!directionOf(i.category)) return { ok: false, message: 'ধরন সঠিক নয়' };
  let amount = i.amountTk ?? null;
  if (amount === null && i.quantity != null && i.unitPriceTk != null) amount = i.quantity * i.unitPriceTk;
  if (amount === null || !Number.isFinite(amount) || amount <= 0) return { ok: false, message: 'টাকার পরিমাণ দিন' };
  if (amount > MAX_AMOUNT_TK) return { ok: false, message: 'টাকার পরিমাণ অনেক বেশি মনে হচ্ছে' };
  if (i.quantity != null && (!Number.isFinite(i.quantity) || i.quantity <= 0)) return { ok: false, message: 'পরিমাণ সঠিক নয়' };
  return { ok: true, amountTk: Math.round(amount * 100) / 100 };
}

export interface LedgerRow {
  direction: string;
  category: string;
  amountTk: number;
  stage: string | null;
}

export interface MonthSummary {
  incomeTk: number;
  expenseTk: number;
  netTk: number;
  byCategory: Array<{ category: string; direction: Direction; totalTk: number }>;
  byStageExpense: Array<{ stage: string | null; totalTk: number }>;
  /** Total expense ÷ milk liters recorded in the same period; null when no milk was recorded. */
  costPerLiterTk: number | null;
  feedCostPerLiterTk: number | null;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

export function summarizeLedger(rows: readonly LedgerRow[], milkLiters: number): MonthSummary {
  let income = 0;
  let expense = 0;
  let feed = 0;
  const cat = new Map<string, { direction: Direction; total: number }>();
  const stage = new Map<string | null, number>();
  for (const r of rows) {
    const dir = directionOf(r.category);
    if (!dir) continue;
    if (dir === 'INCOME') income += r.amountTk;
    else {
      expense += r.amountTk;
      if (r.category === 'FEED') feed += r.amountTk;
      stage.set(r.stage, (stage.get(r.stage) ?? 0) + r.amountTk);
    }
    const c = cat.get(r.category) ?? { direction: dir, total: 0 };
    c.total += r.amountTk;
    cat.set(r.category, c);
  }
  return {
    incomeTk: r2(income),
    expenseTk: r2(expense),
    netTk: r2(income - expense),
    byCategory: [...cat.entries()].map(([category, v]) => ({ category, direction: v.direction, totalTk: r2(v.total) })).sort((a, b) => b.totalTk - a.totalTk),
    byStageExpense: [...stage.entries()].map(([s, total]) => ({ stage: s, totalTk: r2(total) })).sort((a, b) => b.totalTk - a.totalTk),
    costPerLiterTk: milkLiters > 0 ? r2(expense / milkLiters) : null,
    feedCostPerLiterTk: milkLiters > 0 ? r2(feed / milkLiters) : null,
  };
}

/** First and last day (YYYY-MM-DD) of a month key "YYYY-MM". */
export function monthRange(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}` };
}
