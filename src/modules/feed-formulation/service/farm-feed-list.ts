/**
 * The farm's own feed list: the feeds a farmer keeps, chosen ONCE and used for every animal's ration.
 * Pure helpers (no storage): the adapter reads / writes it from the `Setting` table.
 */
import { validateCustomIngredients, type CustomIngredientInput } from './feed-formulation.service.js';

export const FARM_FEED_LIST_MAX_CODES = 80;
export const FARM_FEED_LIST_MAX_CUSTOM = 10;

/** What is stored for a farm. Every code in own / buy / preferred / limited is also in `codes` or `custom`. */
export interface FarmFeedListData {
  /** Catalogue feeds. */
  codes: string[];
  /** Company / local feeds the farmer typed in himself (with the bag-label values and his price). */
  custom: CustomIngredientInput[];
  /** The farmer's own price per kg for a catalogue feed (optional). */
  prices: Record<string, number>;
  /** "নিজের মজুতে আছে" */
  own: string[];
  /** "বাইরে থেকে কিনতে হতে পারে" */
  buy: string[];
  /** "বেশি দিতে চাই" */
  preferred: string[];
  /** "কম দিতে চাই" (never together with preferred) */
  limited: string[];
  /** Feeds retained in the catalogue but currently unavailable for formulation. */
  unavailable: string[];
}

export const EMPTY_FARM_FEED_LIST: FarmFeedListData = { codes: [], custom: [], prices: {}, own: [], buy: [], preferred: [], limited: [], unavailable: [] };

export interface FarmFeedListInput {
  codes?: unknown;
  custom?: unknown;
  prices?: unknown;
  own?: unknown;
  buy?: unknown;
  preferred?: unknown;
  limited?: unknown;
  unavailable?: unknown;
}

const strings = (v: unknown, max: number): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 96))].slice(0, max) : []);

/** Reads what was stored (or sent) into a clean list. Unknown catalogue codes, stray flags and bad custom feeds are dropped, never thrown on. */
export function normalizeFarmFeedList(raw: FarmFeedListInput | null | undefined, knownCodes: ReadonlySet<string>): FarmFeedListData {
  if (!raw) return { ...EMPTY_FARM_FEED_LIST };
  const codes = strings(raw.codes, FARM_FEED_LIST_MAX_CODES).filter((c) => knownCodes.has(c));
  const customRaw = Array.isArray(raw.custom) ? (raw.custom as CustomIngredientInput[]).slice(0, FARM_FEED_LIST_MAX_CUSTOM) : [];
  const custom = customRaw.filter((c) => c && typeof c === 'object' && validateCustomIngredients([c]).length === 0);
  const usable = new Set<string>([...codes, ...custom.map((c) => c.code)]);
  const within = (v: unknown): string[] => strings(v, FARM_FEED_LIST_MAX_CODES + FARM_FEED_LIST_MAX_CUSTOM).filter((c) => usable.has(c));
  const preferred = within(raw.preferred);
  const limited = within(raw.limited).filter((c) => !preferred.includes(c));
  const prices: Record<string, number> = {};
  if (raw.prices && typeof raw.prices === 'object') {
    for (const [code, v] of Object.entries(raw.prices as Record<string, unknown>)) {
      if (codes.includes(code) && typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 2000) prices[code] = v;
    }
  }
  return { codes, custom, prices, own: within(raw.own), buy: within(raw.buy), preferred, limited, unavailable: within(raw.unavailable) };
}

/** Merges feeds into the list (used when a "no ration" page asks for more feeds). Existing flags and prices stay. */
export function addToFarmFeedList(list: FarmFeedListData, codes: readonly string[], knownCodes: ReadonlySet<string>): FarmFeedListData {
  return normalizeFarmFeedList({ ...list, codes: [...list.codes, ...codes], buy: [...list.buy, ...codes.filter((c) => !list.codes.includes(c))] }, knownCodes);
}

/** Takes feeds out of the list (and every flag / price that pointed at them). */
export function removeFromFarmFeedList(list: FarmFeedListData, codes: readonly string[], knownCodes: ReadonlySet<string>): FarmFeedListData {
  const drop = new Set(codes);
  const keep = (c: string): boolean => !drop.has(c);
  return normalizeFarmFeedList(
    {
      codes: list.codes.filter(keep),
      custom: list.custom.filter((c) => keep(c.code)),
      prices: Object.fromEntries(Object.entries(list.prices).filter(([c]) => keep(c))),
      own: list.own.filter(keep),
      buy: list.buy.filter(keep),
      preferred: list.preferred.filter(keep),
      limited: list.limited.filter(keep),
      unavailable: list.unavailable.filter(keep),
    },
    knownCodes,
  );
}
