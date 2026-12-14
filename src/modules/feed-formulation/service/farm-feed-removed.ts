/**
 * Feeds a farmer REMOVED from his farm on purpose ("খাবার মুছুন"). Rations saved before that still list them, so each such
 * ration is flagged "work it out again" until it is rebuilt without them. Stored in `Setting` as { codes: string[] }.
 * A feed that is added back leaves the list.
 */
import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';

const key = (customerId: string): string => `feed.farm-removed:${customerId}`;

export async function getRemovedFeedCodes(customerId: string): Promise<string[]> {
  const row = await getPrisma().setting.findUnique({ where: { key: key(customerId) } });
  const v = (row?.valueJson ?? null) as { codes?: unknown } | null;
  return Array.isArray(v?.codes) ? v!.codes.filter((c): c is string => typeof c === 'string') : [];
}

async function save(customerId: string, codes: string[]): Promise<void> {
  const valueJson = { codes: [...new Set(codes)].slice(0, 200) } as unknown as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({ where: { key: key(customerId) }, create: { key: key(customerId), valueJson }, update: { valueJson } });
}

export async function markFeedsRemoved(customerId: string, codes: readonly string[]): Promise<void> {
  if (codes.length === 0) return;
  await save(customerId, [...(await getRemovedFeedCodes(customerId)), ...codes]);
}

/** Feeds put back on the farm are no longer "removed". */
export async function unmarkFeedsRemoved(customerId: string, codes: readonly string[]): Promise<void> {
  if (codes.length === 0) return;
  const cur = await getRemovedFeedCodes(customerId);
  if (!cur.some((c) => codes.includes(c))) return;
  await save(customerId, cur.filter((c) => !codes.includes(c)));
}
