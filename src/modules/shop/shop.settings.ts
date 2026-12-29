/**
 * Shop settings. Stored in the existing `Setting` table under the `shop.` prefix, so an admin can
 * change a value without a code change. An unset value is a real state, not a zero:
 *  - delivery fee unset  -> the app says the fee is confirmed when the order is confirmed, and offers
 *    cash on delivery only (no online payment for an amount nobody can name yet);
 *  - return window unset -> no number of days is shown anywhere.
 */
import { prisma } from './shop.shared.js';

export type ShopSettings = {
  deliveryFeeBdt: number | null;
  freeDeliveryMinBdt: number | null;
  comparisonFreshnessDays: number;
  showOtherSiteNames: boolean;
  returnWindowDays: number | null;
  paymentMethods: Array<'COD' | 'WALLET' | 'ONLINE'>;
  prescriptionMaxQuantity: number;
  /** B5: staff can switch off the cleaned source description on a product page. */
  showSourceDescriptions: boolean;
};

const KEYS = {
  deliveryFeeBdt: 'shop.deliveryFeeBdt',
  freeDeliveryMinBdt: 'shop.freeDeliveryMinBdt',
  comparisonFreshnessDays: 'shop.comparisonFreshnessDays',
  showOtherSiteNames: 'shop.showOtherSiteNames',
  returnWindowDays: 'shop.returnWindowDays',
  paymentMethods: 'shop.paymentMethods',
  prescriptionMaxQuantity: 'shop.prescriptionMaxQuantity',
  showSourceDescriptions: 'shop.showSourceDescriptions',
} as const;

const DEFAULTS: ShopSettings = {
  deliveryFeeBdt: null,
  freeDeliveryMinBdt: null,
  comparisonFreshnessDays: 30,
  showOtherSiteNames: true,
  returnWindowDays: null,
  paymentMethods: ['COD'],
  prescriptionMaxQuantity: 10,
  showSourceDescriptions: true,
};

let cache: { at: number; value: ShopSettings } | null = null;
const TTL_MS = 30_000;

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export async function readShopSettings(): Promise<ShopSettings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const rows = await prisma().setting.findMany({
    where: { key: { in: Object.values(KEYS) } },
    select: { key: true, valueJson: true },
  });
  const byKey = new Map(rows.map((r) => [r.key, r.valueJson]));
  const raw = (key: string): unknown => byKey.get(key);

  const methods = raw(KEYS.paymentMethods);
  const settings: ShopSettings = {
    deliveryFeeBdt: num(raw(KEYS.deliveryFeeBdt)),
    freeDeliveryMinBdt: num(raw(KEYS.freeDeliveryMinBdt)),
    comparisonFreshnessDays: num(raw(KEYS.comparisonFreshnessDays)) ?? DEFAULTS.comparisonFreshnessDays,
    showOtherSiteNames: typeof raw(KEYS.showOtherSiteNames) === 'boolean' ? (raw(KEYS.showOtherSiteNames) as boolean) : true,
    returnWindowDays: num(raw(KEYS.returnWindowDays)),
    paymentMethods: Array.isArray(methods)
      ? (methods.filter((m): m is 'COD' | 'WALLET' | 'ONLINE' => m === 'COD' || m === 'WALLET' || m === 'ONLINE'))
      : DEFAULTS.paymentMethods,
    prescriptionMaxQuantity: num(raw(KEYS.prescriptionMaxQuantity)) ?? DEFAULTS.prescriptionMaxQuantity,
    showSourceDescriptions:
      typeof raw(KEYS.showSourceDescriptions) === 'boolean' ? (raw(KEYS.showSourceDescriptions) as boolean) : DEFAULTS.showSourceDescriptions,
  };
  if (!settings.paymentMethods.length) settings.paymentMethods = ['COD'];
  if (settings.deliveryFeeBdt === null) settings.paymentMethods = ['COD'];
  cache = { at: Date.now(), value: settings };
  return settings;
}

/** Invalidates the in-process cache after a staff write. */
export function invalidateShopSettings(): void {
  cache = null;
}

export async function writeShopSetting(key: keyof typeof KEYS, value: unknown): Promise<void> {
  const settingKey = KEYS[key];
  await prisma().setting.upsert({
    where: { key: settingKey },
    create: { key: settingKey, valueJson: value as never },
    update: { valueJson: value as never },
  });
  invalidateShopSettings();
}

export { KEYS as SHOP_SETTING_KEYS, DEFAULTS as SHOP_SETTING_DEFAULTS };
