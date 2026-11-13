/**
 * Price resolution for the formulation engine (pure).
 *
 * Rule set by the owner: the MAIN price table is set up from the admin panel. Farmers and vendors may
 * view prices and PROPOSE changes, but a proposal never alters the main table until an admin approves it
 * (every time). The engine therefore reads only approved main prices, unless the caller explicitly passes a
 * farmer's private price for his own ration — that is reported with its source so the UI can label it.
 */
export type PriceSource = 'ADMIN_MAIN' | 'FARMER_PRIVATE';

export interface MainPrice {
  code: string;
  priceTkPerKg: number;
  /** ISO date the admin last confirmed this price. */
  confirmedAt: string;
  /** Only approved rows are used. */
  approved: boolean;
}

export interface ResolvedPrices {
  prices: Record<string, number>;
  sources: Record<string, PriceSource>;
  staleCodes: string[];
  missingCodes: string[];
}

export function resolvePrices(
  codes: string[],
  main: MainPrice[],
  opts: { farmerPrivate?: Record<string, number>; now?: Date; staleAfterDays?: number } = {},
): ResolvedPrices {
  const now = opts.now ?? new Date();
  const staleMs = (opts.staleAfterDays ?? 45) * 86_400_000;
  const prices: Record<string, number> = {};
  const sources: Record<string, PriceSource> = {};
  const staleCodes: string[] = [];
  const missingCodes: string[] = [];

  for (const code of codes) {
    const own = opts.farmerPrivate?.[code];
    if (own !== undefined && Number.isFinite(own) && own > 0) {
      prices[code] = own;
      sources[code] = 'FARMER_PRIVATE';
      continue;
    }
    const row = main.find((m) => m.code === code && m.approved && Number.isFinite(m.priceTkPerKg) && m.priceTkPerKg > 0);
    if (!row) {
      missingCodes.push(code);
      continue;
    }
    prices[code] = row.priceTkPerKg;
    sources[code] = 'ADMIN_MAIN';
    if (now.getTime() - new Date(row.confirmedAt).getTime() > staleMs) staleCodes.push(code);
  }
  return { prices, sources, staleCodes, missingCodes };
}
