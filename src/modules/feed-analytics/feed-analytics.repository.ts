import type { Prisma } from '@/generated/prisma/client';
import { FeedUnit } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma.js';

function parseBusinessDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export class FeedAnalyticsRepository {
  async countLivestock(customerId: string, farmRef: string) {
    const animals = await prisma.animal.findMany({
      where: { ownerId: customerId, farmId: farmRef, deletedAt: null },
      select: { status: true, species: { select: { code: true } } },
    });
    const counts = new Map<string, { species: string; lifecycleStatus: string; _count: { _all: number } }>();
    for (const a of animals) {
      const key = `${a.species.code}|${a.status}`;
      const row = counts.get(key) ?? { species: a.species.code, lifecycleStatus: a.status, _count: { _all: 0 } };
      row._count._all += 1;
      counts.set(key, row);
    }
    return [...counts.values()];
  }

  async sumFeedConsumptionCost(
    customerId: string,
    farmRef: string,
    from: Date,
    to: Date,
  ) {
    const agg = await prisma.feedConsumption.aggregate({
      where: {
        customerId,
        farmRef,
        recordedDate: { gte: from, lte: to },
      },
      _sum: { costBdt: true, amount: true },
    });
    return agg;
  }

  async listFeedConsumptions(
    customerId: string,
    farmRef: string,
    from: Date,
    to: Date,
  ) {
    return prisma.feedConsumption.findMany({
      where: {
        customerId,
        farmRef,
        recordedDate: { gte: from, lte: to },
      },
      select: {
        amount: true,
        unit: true,
        costBdt: true,
        feedInventory: {
          select: { defaultBagWeightKg: true },
        },
      },
    });
  }

  async sumFeedPurchaseCost(
    customerId: string,
    farmRef: string,
    from: Date,
    to: Date,
  ) {
    return prisma.feedPurchase.aggregate({
      where: {
        customerId,
        farmRef,
        purchasedAt: { gte: from, lte: to },
      },
      _sum: { totalCostBdt: true },
    });
  }

  async sumLivestockExpenses(
    customerId: string,
    farmRef: string,
    from: Date,
    to: Date,
  ) {
    const [totalAgg, byCategory] = await Promise.all([
      prisma.livestockExpense.aggregate({
        where: {
          customerId,
          farmRef,
          recordedDate: { gte: from, lte: to },
        },
        _sum: { amountBdt: true },
      }),
      prisma.livestockExpense.groupBy({
        by: ['category'],
        where: {
          customerId,
          farmRef,
          recordedDate: { gte: from, lte: to },
        },
        _sum: { amountBdt: true },
      }),
    ]);

    return { totalAgg, byCategory };
  }

  async countLowStockFeedInventory(customerId: string, farmRef: string) {
    const rows = await prisma.feedInventory.findMany({
      where: {
        customerId,
        farmRef,
        deletedAt: null,
        isActive: true,
        lowStockThreshold: { not: null },
      },
      select: {
        quantityOnHand: true,
        lowStockThreshold: true,
      },
    });

    return rows.filter((row) => {
      const onHand = Number(row.quantityOnHand);
      const threshold = row.lowStockThreshold != null ? Number(row.lowStockThreshold) : null;
      return threshold != null && onHand <= threshold;
    }).length;
  }

  async countActiveLivestock(customerId: string, farmRef: string) {
    return prisma.animal.count({
      where: {
        ownerId: customerId,
        farmId: farmRef,
        deletedAt: null,
        status: 'ACTIVE',
      },
    });
  }

  async upsertAnalyticsCache(params: {
    customerId: string;
    farmRef: string;
    cacheKey: string;
    periodStart: Date;
    periodEnd: Date;
    metricsJson: Prisma.InputJsonValue;
    expiresAt: Date;
  }) {
    return prisma.feedAnalyticsCache.upsert({
      where: {
        customerId_farmRef_cacheKey: {
          customerId: params.customerId,
          farmRef: params.farmRef,
          cacheKey: params.cacheKey,
        },
      },
      create: {
        customerId: params.customerId,
        farmRef: params.farmRef,
        cacheKey: params.cacheKey,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        metricsJson: params.metricsJson,
        expiresAt: params.expiresAt,
      },
      update: {
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        metricsJson: params.metricsJson,
        expiresAt: params.expiresAt,
      },
    });
  }
}

let repositorySingleton: FeedAnalyticsRepository | undefined;

export function getFeedAnalyticsRepository(): FeedAnalyticsRepository {
  if (!repositorySingleton) {
    repositorySingleton = new FeedAnalyticsRepository();
  }
  return repositorySingleton;
}

export function consumptionAmountToKg(
  amount: Prisma.Decimal,
  unit: FeedUnit,
  bagWeightKg?: Prisma.Decimal | null,
): number {
  const value = Number(amount);
  switch (unit) {
    case FeedUnit.KG:
      return value;
    case FeedUnit.BAG: {
      const bagWeight = bagWeightKg != null ? Number(bagWeightKg) : 40;
      return value * bagWeight;
    }
    default:
      return 0;
  }
}

export { parseBusinessDate };
