/**
 * The farm's feed library (খামারের খাদ্য-ভাণ্ডার) is the ONE place a farm's feeds live. A ration can only use feeds
 * from it - a feed is added to the library first, never straight from a ration page. Taking a feed out of the library
 * suspends every ration that still lists it until that ration is worked out again.
 *
 * PD products (PD_*) are the engine's own suggestion and stay outside this rule.
 */
import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';

import { addToFarmFeedList, normalizeFarmFeedList, type FarmFeedListData, type FarmFeedListInput } from './farm-feed-list.js';
import { createPrismaFeedStore } from './feed-store.prisma.js';

export const farmListKey = (customerId: string): string => `feed.farm-list:${customerId}`;

export const isPdProductCode = (code: string): boolean => code.startsWith('PD_');

export async function knownCatalogueCodes(): Promise<Set<string>> {
  return new Set((await createPrismaFeedStore().listIngredientRecords()).map((r) => r.ingredientCode));
}

export interface FarmLibrary {
  list: FarmFeedListData;
  /** Catalogue + custom codes the farm keeps. */
  codes: Set<string>;
  /** True when the list was saved just now from what the farm already used (first read of an old farm). */
  materialized: boolean;
}

/**
 * Reads the library. A farm that never saved a list gets one made once from its store and its active rations (so old
 * farms keep working), and it is saved - after that the library is the only source and nothing is inferred again.
 */
export async function loadFarmLibrary(customerId: string): Promise<FarmLibrary> {
  const prisma = getPrisma();
  const known = await knownCatalogueCodes();
  const row = await prisma.setting.findUnique({ where: { key: farmListKey(customerId) } });
  let list = normalizeFarmFeedList((row?.valueJson ?? null) as FarmFeedListInput | null, known);
  let materialized = false;
  if (!row) {
    const [stock, plans] = await Promise.all([
      prisma.farmFeedStock.findMany({ where: { customerId, isActive: true }, select: { feedCode: true } }),
      prisma.feedRationPlan.findMany({ where: { customerId, status: 'ACTIVE', animalId: { not: null } }, select: { ration: true } }),
    ]);
    const codes = new Set<string>(stock.map((s) => s.feedCode));
    for (const p of plans) {
      const lines = (p.ration as { lines?: { code?: unknown }[] } | null)?.lines ?? [];
      for (const l of lines) if (typeof l.code === 'string' && !isPdProductCode(l.code)) codes.add(l.code);
    }
    list = addToFarmFeedList(list, [...codes], known);
    if (list.codes.length > 0) {
      const valueJson = list as unknown as Prisma.InputJsonValue;
      await prisma.setting.upsert({ where: { key: farmListKey(customerId) }, create: { key: farmListKey(customerId), valueJson }, update: { valueJson } });
      materialized = true;
    }
  }
  return { list, codes: new Set([...list.codes, ...list.custom.map((c) => c.code)]), materialized };
}

/** Codes of a ration's lines that are no longer in the farm's library (PD products excluded). */
export function linesOutsideLibrary<L extends { code?: string | undefined }>(lines: readonly L[], library: FarmLibrary): L[] {
  return lines.filter((l) => typeof l.code === 'string' && !isPdProductCode(l.code) &&
    (!library.codes.has(l.code) || library.list.unavailable.includes(l.code)));
}
