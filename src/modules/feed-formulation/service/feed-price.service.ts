import { getPrisma } from '../../../shared/database/prisma.js';
import { listMainPriceRows } from './feed-store.prisma.js';

export type FeedPriceSource = 'OWN' | 'SYSTEM';
export type FeedPrice = { price: number; source: FeedPriceSource };

/**
 * One canonical price lookup for mobile feed calculations.
 * Priority: farm stock price -> farmer feed list -> approved system market price.
 */
export async function loadFeedPrices(
  customerId: string,
  codes: string[]
): Promise<Map<string, FeedPrice>> {
  const out = new Map<string, FeedPrice>();
  if (codes.length === 0) return out;
  const prisma = getPrisma();
  const [stocks, listRow, market] = await Promise.all([
    prisma.farmFeedStock.findMany({
      where: { customerId, feedCode: { in: codes } },
      select: { feedCode: true, priceTkPerKg: true },
    }),
    prisma.setting.findUnique({ where: { key: `feed.farm-list:${customerId}` } }),
    listMainPriceRows(''),
  ]);
  const listPrices = ((listRow?.valueJson as { prices?: Record<string, number> } | null)?.prices ??
    {}) as Record<string, number>;
  const systemPrices = new Map(
    market.filter((m) => m.priceBdtPerKg > 0).map((m) => [m.ingredientCode, m.priceBdtPerKg])
  );
  for (const code of codes) {
    const own = stocks.find((x) => x.feedCode === code)?.priceTkPerKg;
    if (own && Number(own) > 0) out.set(code, { price: Number(own), source: 'OWN' });
    else if (typeof listPrices[code] === 'number' && listPrices[code]! > 0)
      out.set(code, { price: listPrices[code]!, source: 'OWN' });
    else if (systemPrices.has(code))
      out.set(code, { price: systemPrices.get(code)!, source: 'SYSTEM' });
  }
  return out;
}
