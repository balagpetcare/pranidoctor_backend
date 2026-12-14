import { z } from 'zod';

import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { requireMobileCustomer } from '../../../legacy/web/lib/mobile-auth/guard.js';
import type { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { loadFeedPrices } from '../../feed-formulation/service/feed-price.service.js';
import { loadSummary } from './farm-feed-store.adapter.js';

/**
 * The farm's shopping list (কেনার তালিকা): raw feeds the farmer decided to buy, with how much. Kept in one setting per farm
 * (feed.shopping:<farmId>). Buying is recorded in the feed store (ledger PURCHASE); the app then takes the item off this list.
 */
const r1 = (n: number): number => Math.round(n * 10) / 10;
const shoppingKey = (farmId: string): string => `feed.shopping:${farmId}`;

interface ShoppingItem {
  code: string;
  nameBn: string;
  kg: number;
  group?: string | undefined;
  addedAt: string;
}

async function readItems(farmId: string): Promise<ShoppingItem[]> {
  const row = await getPrisma().setting.findUnique({ where: { key: shoppingKey(farmId) } });
  const value = row?.valueJson as { items?: unknown } | ShoppingItem[] | null;
  // Keep old rows readable: an earlier client stored the list directly as an array.
  const v = Array.isArray(value) ? value : value?.items;
  return Array.isArray(v)
    ? v.filter((item): item is ShoppingItem => {
        if (!item || typeof item !== 'object') return false;
        const x = item as Partial<ShoppingItem>;
        return (
          typeof x.code === 'string' &&
          typeof x.nameBn === 'string' &&
          typeof x.kg === 'number' &&
          x.kg > 0
        );
      })
    : [];
}
async function writeItems(farmId: string, items: ShoppingItem[]): Promise<void> {
  const valueJson = { items } as unknown as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({
    where: { key: shoppingKey(farmId) },
    create: { key: shoppingKey(farmId), valueJson },
    update: { valueJson },
  });
}

async function ownedFarm(customerId: string, farmId: string) {
  return getPrisma().farm.findFirst({
    where: { id: farmId, customerId, active: true },
    select: { id: true },
  });
}

export async function handleFeedShopping(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  const cid = auth.ctx.customerProfileId;
  const farmId = new URL(request.url).searchParams.get('farmId');
  if (!farmId) return jsonError('VALIDATION_ERROR', 'farmId দিন', 422);
  if (!(await ownedFarm(cid, farmId)))
    return jsonError('FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।', 404);
  const [manualItems, store] = await Promise.all([readItems(farmId), loadSummary(cid, 7)]);
  // The store summary is the canonical DB-backed calculation of what must be bought.
  // Keep manually added rows too, because they may be an explicit purchase decision
  // even when the current ration no longer requires that feed.
  const itemsByCode = new Map(manualItems.map((item) => [item.code, item]));
  for (const line of store.summary.shopping) {
    if (!itemsByCode.has(line.code)) {
      itemsByCode.set(line.code, {
        code: line.code,
        nameBn: line.nameBn,
        kg: line.buyKg,
        addedAt: new Date().toISOString(),
      });
    }
  }
  const items = [...itemsByCode.values()];
  const stocks = await getPrisma().farmFeedStock.findMany({
    where: { customerId: cid, feedCode: { in: items.map((i) => i.code) } },
  });
  const by = new Map(stocks.map((s) => [s.feedCode, s]));
  const prices = await loadFeedPrices(
    cid,
    items.map((i) => i.code)
  );
  let total = 0;
  let totalKnown = true;
  const out = items.map((i) => {
    const s = by.get(i.code);
    const pr = prices.get(i.code);
    const price = pr?.price ?? null;
    const cost = price === null ? null : Math.round(price * i.kg);
    if (cost === null) totalKnown = false;
    else total += cost;
    return {
      ...i,
      onHandKg: s ? Math.max(0, Number(s.onHandKg)) : 0,
      priceTkPerKg: price,
      priceSource: pr?.source ?? null,
      bagKg: s?.bagKg ? Number(s.bagKg) : null,
      estCostTk: cost,
      isPd: i.code.startsWith('PD_'),
    };
  });
  return jsonOk({ items: out, totalCostTk: totalKnown || total > 0 ? total : null, totalKnown });
}

const itemSchema = z.object({
  code: z.string().min(1).max(96),
  nameBn: z.string().min(1).max(160),
  kg: z.number().positive().max(100000),
  group: z.string().max(16).optional(),
});
const postSchema = z.discriminatedUnion('action', [
  z.object({
    farmId: z.string().min(1),
    action: z.literal('add'),
    items: z.array(itemSchema).min(1).max(40),
  }),
  z.object({
    farmId: z.string().min(1),
    action: z.literal('remove'),
    codes: z.array(z.string().min(1).max(96)).min(1).max(40),
  }),
  z.object({ farmId: z.string().min(1), action: z.literal('clear') }),
]);

export async function handleFeedShoppingPost(request: Request): Promise<Response> {
  const auth = await requireMobileCustomer(request);
  if (!auth.ok) return auth.response;
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be JSON', 400);
  }
  const p = postSchema.safeParse(json);
  if (!p.success) return jsonError('VALIDATION_ERROR', 'সঠিক তথ্য দিন', 422, p.error.flatten());
  const d = p.data;
  if (!(await ownedFarm(auth.ctx.customerProfileId, d.farmId)))
    return jsonError('FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।', 404);
  let items = await readItems(d.farmId);
  if (d.action === 'add') {
    const now = new Date().toISOString();
    for (const n of d.items) {
      const kg = r1(n.kg);
      const i = items.findIndex((x) => x.code === n.code);
      if (i >= 0)
        items[i] = {
          ...items[i]!,
          nameBn: n.nameBn,
          kg: Math.max(items[i]!.kg, kg),
          group: n.group ?? items[i]!.group,
        };
      else items.push({ code: n.code, nameBn: n.nameBn, kg, group: n.group, addedAt: now });
    }
  } else if (d.action === 'remove') {
    items = items.filter((x) => !d.codes.includes(x.code));
  } else {
    items = [];
  }
  await writeItems(d.farmId, items);
  return jsonOk({ ok: true, count: items.length });
}
