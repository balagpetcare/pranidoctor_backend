/**
 * বইঘর settings, stored in the existing `Setting` table under the `books.` prefix, like the shop.
 * Sales stay closed until the owner decides how paid books are sold (G); every open value is a
 * deliberate state, never a default that sells something.
 */
import { prisma } from './books.shared.js';

export interface BookSettings {
  salesOpen: boolean;
  paymentMethods: Array<'WALLET' | 'ONLINE'>;
  uploadMaxMb: number;
  devicesPerAccount: number | null;
  screenshotBlockPaid: boolean;
  buyerMarkOnPages: boolean;
  /** Q11: what the buyer mark prints — the masked phone, or a short account code. */
  buyerMarkKind: 'phone' | 'code';
  doctorButton: boolean;
  downloadsAllowed: boolean;
}

const KEYS = {
  salesOpen: 'books.salesOpen',
  paymentMethods: 'books.paymentMethods',
  uploadMaxMb: 'books.uploadMaxMb',
  devicesPerAccount: 'books.devicesPerAccount',
  screenshotBlockPaid: 'books.screenshotBlockPaid',
  buyerMarkOnPages: 'books.buyerMarkOnPages',
  buyerMarkKind: 'books.buyerMarkKind',
  doctorButton: 'books.doctorButton',
  downloadsAllowed: 'books.downloadsAllowed',
} as const;

export const BOOK_SETTING_DEFAULTS: BookSettings = {
  salesOpen: false,
  paymentMethods: ['WALLET', 'ONLINE'],
  uploadMaxMb: 100,
  devicesPerAccount: null,
  screenshotBlockPaid: true,
  buyerMarkOnPages: false,
  buyerMarkKind: 'phone',
  doctorButton: true,
  downloadsAllowed: true,
};

let cache: { at: number; value: BookSettings } | null = null;
const TTL_MS = 30_000;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

export async function readBookSettings(): Promise<BookSettings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const rows = await prisma().setting.findMany({
    where: { key: { in: Object.values(KEYS) } },
    select: { key: true, valueJson: true },
  });
  const byKey = new Map(rows.map((r) => [r.key, r.valueJson]));
  const raw = (k: string): unknown => byKey.get(k);
  const methods = raw(KEYS.paymentMethods);
  const value: BookSettings = {
    salesOpen: bool(raw(KEYS.salesOpen), BOOK_SETTING_DEFAULTS.salesOpen),
    paymentMethods: Array.isArray(methods)
      ? methods.filter((m): m is 'WALLET' | 'ONLINE' => m === 'WALLET' || m === 'ONLINE')
      : BOOK_SETTING_DEFAULTS.paymentMethods,
    uploadMaxMb: num(raw(KEYS.uploadMaxMb)) ?? BOOK_SETTING_DEFAULTS.uploadMaxMb,
    devicesPerAccount: num(raw(KEYS.devicesPerAccount)),
    screenshotBlockPaid: bool(raw(KEYS.screenshotBlockPaid), BOOK_SETTING_DEFAULTS.screenshotBlockPaid),
    buyerMarkOnPages: bool(raw(KEYS.buyerMarkOnPages), BOOK_SETTING_DEFAULTS.buyerMarkOnPages),
    buyerMarkKind: raw(KEYS.buyerMarkKind) === 'code' ? 'code' : 'phone',
    doctorButton: bool(raw(KEYS.doctorButton), BOOK_SETTING_DEFAULTS.doctorButton),
    downloadsAllowed: bool(raw(KEYS.downloadsAllowed), BOOK_SETTING_DEFAULTS.downloadsAllowed),
  };
  if (!value.paymentMethods.length) value.paymentMethods = BOOK_SETTING_DEFAULTS.paymentMethods;
  cache = { at: Date.now(), value };
  return value;
}

export function invalidateBookSettings(): void {
  cache = null;
}

export async function writeBookSetting(key: keyof typeof KEYS, value: unknown): Promise<void> {
  await prisma().setting.upsert({
    where: { key: KEYS[key] },
    create: { key: KEYS[key], valueJson: value as never },
    update: { valueJson: value as never },
  });
  invalidateBookSettings();
}

export { KEYS as BOOK_SETTING_KEYS };
