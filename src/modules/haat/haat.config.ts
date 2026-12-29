import { getPrisma } from '../../shared/database/prisma.js';

export const HAAT_CONFIG_KEY = 'haat.config';
/** User ids an admin has stopped from selling in the Haat: `{ "userIds": [] }`. */
export const HAAT_SELLER_BANS_KEY = 'haat.sellerBans';

export type HaatConfig = {
  expiryDays: number;
  maxPhotos: number;
  maxActiveListings: number;
  maxDailyRequests: number;
  defaultDistanceKm: number;
  phoneRevealEnabled: boolean;
};

export const HAAT_CONFIG_LIMITS = {
  expiryDays: [1, 180],
  maxPhotos: [1, 20],
  maxActiveListings: [1, 500],
  maxDailyRequests: [1, 500],
  defaultDistanceKm: [1, 700],
} as const;

const DEFAULTS: HaatConfig = {
  expiryDays: 30,
  maxPhotos: 8,
  maxActiveListings: 20,
  maxDailyRequests: 10,
  defaultDistanceKm: 50,
  phoneRevealEnabled: true,
};

/** Unknown or out-of-range values fall back to the default, so a bad save can never switch a limit off. */
export function parseHaatConfig(value: unknown): HaatConfig {
  const v = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const pick = (key: keyof typeof HAAT_CONFIG_LIMITS): number => {
    const n = Number(v[key]);
    const [min, max] = HAAT_CONFIG_LIMITS[key];
    return Number.isInteger(n) && n >= min && n <= max ? n : DEFAULTS[key];
  };
  return {
    expiryDays: pick('expiryDays'),
    maxPhotos: pick('maxPhotos'),
    maxActiveListings: pick('maxActiveListings'),
    maxDailyRequests: pick('maxDailyRequests'),
    defaultDistanceKm: pick('defaultDistanceKm'),
    phoneRevealEnabled: v['phoneRevealEnabled'] !== false,
  };
}

export async function loadHaatConfig(): Promise<HaatConfig> {
  const row = await getPrisma().setting.findUnique({ where: { key: HAAT_CONFIG_KEY } });
  return parseHaatConfig(row?.valueJson);
}

export async function loadBannedSellers(): Promise<string[]> {
  const row = await getPrisma().setting.findUnique({ where: { key: HAAT_SELLER_BANS_KEY } });
  const ids = (row?.valueJson as { userIds?: unknown } | null)?.userIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}
