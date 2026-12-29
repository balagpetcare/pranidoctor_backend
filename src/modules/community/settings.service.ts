import { db, invalid, type Json } from './community.shared.js';

/** Everything an admin can tune without a release. One row per key in `community_platform_settings`. */
export const SETTING_DEFAULTS = {
  enabled: false,
  feedEveryN: 3,
  feedStartAfter: 2,
  gatewayFeePercent: 0,
  popularViews: 500,
  popularDays: 30,
  popularLikes: 50,
  lowTierViews: 100,
  lowTierDays: 60,
  mediaTieringEnabled: false,
  originalRetentionDays: 30,
  minFreeLessons: 0,
  maxFreeLessons: 0,
  messagingDefault: true,
  newConversationsPerDay: 20,
  newAccountConversationsPerDay: 5,
  autoHideReports: 3,
  messageRetentionDays: 730,
  // Emergency switches: each stops one thing for everybody, instantly, without touching any data.
  postingEnabled: true,
  commentsEnabled: true,
  messagingEnabled: true,
  courseSalesEnabled: true,
};
export type CommunitySettings = typeof SETTING_DEFAULTS;
export type SettingKey = keyof CommunitySettings;

const RANGE: Partial<Record<SettingKey, [number, number]>> = {
  feedEveryN: [1, 20],
  feedStartAfter: [0, 20],
  gatewayFeePercent: [0, 20],
  popularViews: [1, 1_000_000],
  popularDays: [1, 90],
  popularLikes: [1, 1_000_000],
  lowTierViews: [0, 1_000_000],
  lowTierDays: [7, 365],
  originalRetentionDays: [7, 365],
  minFreeLessons: [0, 50],
  maxFreeLessons: [0, 200],
  newConversationsPerDay: [1, 500],
  newAccountConversationsPerDay: [0, 500],
  autoHideReports: [1, 100],
  // Two years is the owner's minimum; it can be raised, never lowered.
  messageRetentionDays: [730, 3650],
};
const dbKey = (key: SettingKey): string => `community.${key}`;
const isKey = (key: string): key is SettingKey => Object.hasOwn(SETTING_DEFAULTS, key);

function check(key: SettingKey, value: unknown): boolean | number {
  if (typeof SETTING_DEFAULTS[key] === 'boolean') {
    if (typeof value !== 'boolean') throw invalid(`${key}: true বা false দিন।`);
    return value;
  }
  const [min, max] = RANGE[key] ?? [0, 1_000_000];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw invalid(`${key}: মান ${min} থেকে ${max}-এর মধ্যে হতে হবে।`);
  }
  if (key !== 'gatewayFeePercent' && !Number.isInteger(value)) throw invalid(`${key}: পূর্ণ সংখ্যা দিন।`);
  return value;
}

let cached: { at: number; value: CommunitySettings } | null = null;
export const clearSettingsCache = (): void => {
  cached = null;
};

export async function getSettings(): Promise<CommunitySettings> {
  if (cached && Date.now() - cached.at < 15_000) return cached.value;
  const rows = await db().communityPlatformSetting.findMany();
  const value: Json = { ...SETTING_DEFAULTS };
  for (const row of rows) {
    const key = row.key.replace(/^community\./, '');
    if (!isKey(key)) continue;
    try {
      value[key] = check(key, row.value);
    } catch {
      // A bad stored value falls back to the default instead of breaking every request.
    }
  }
  cached = { at: Date.now(), value: value as CommunitySettings };
  return cached.value;
}

export async function saveSettings(patch: Json, adminId: string): Promise<{ before: Json; after: Json }> {
  const current = await getSettings();
  const after: Json = {};
  for (const [key, raw] of Object.entries(patch)) {
    if (!isKey(key)) throw invalid(`অজানা সেটিং: ${key}`);
    after[key] = check(key, raw);
  }
  if (!Object.keys(after).length) throw invalid('কোনো পরিবর্তন দেওয়া হয়নি।');
  const merged = { ...current, ...after };
  if (merged.maxFreeLessons > 0 && merged.minFreeLessons > merged.maxFreeLessons) {
    throw invalid('ফ্রি পাঠের সর্বনিম্ন সংখ্যা সর্বোচ্চের চেয়ে বেশি হতে পারে না।');
  }
  await db().$transaction(
    Object.entries(after).map(([key, value]) =>
      db().communityPlatformSetting.upsert({
        where: { key: dbKey(key as SettingKey) },
        create: { key: dbKey(key as SettingKey), value: value as number | boolean, changedBy: adminId },
        update: { value: value as number | boolean, changedBy: adminId },
      }),
    ),
  );
  clearSettingsCache();
  return { before: Object.fromEntries(Object.keys(after).map((k) => [k, current[k as SettingKey]])), after };
}

/**
 * The feature switch. `COMMUNITY_ENABLED=false` always wins (kill switch), `=true` forces it on,
 * otherwise the admin's own setting decides. Before the migration has run the answer is "off".
 */
export async function communityEnabled(): Promise<boolean> {
  const env = process.env['COMMUNITY_ENABLED']?.trim().toLowerCase();
  if (env === 'false') return false;
  if (env === 'true') return true;
  try {
    return (await getSettings()).enabled;
  } catch {
    return false;
  }
}

export async function getRevenueSplit(): Promise<{ doctorPercent: number; platformPercent: number }> {
  const row = await db().communityRevenueSetting.findFirst({
    where: { effectiveFrom: { lte: new Date() } },
    orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }],
  });
  return row ? { doctorPercent: row.doctorPercent, platformPercent: row.platformPercent } : { doctorPercent: 60, platformPercent: 40 };
}

/** A new row each time: old orders keep the split they were sold with. */
export async function saveRevenueSplit(doctorPercent: unknown, reason: string, adminId: string): Promise<Json> {
  if (typeof doctorPercent !== 'number' || !Number.isInteger(doctorPercent) || doctorPercent < 0 || doctorPercent > 100) {
    throw invalid('ডাক্তারের অংশ ০ থেকে ১০০-এর মধ্যে পূর্ণ সংখ্যা হতে হবে।');
  }
  if (reason.length < 3) throw invalid('পরিবর্তনের কারণ লিখুন।');
  return db().communityRevenueSetting.create({
    data: { doctorPercent, platformPercent: 100 - doctorPercent, changedBy: adminId, reason },
  });
}
