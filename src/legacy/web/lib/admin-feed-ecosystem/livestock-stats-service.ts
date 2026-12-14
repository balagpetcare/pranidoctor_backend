import { prisma } from '@/lib/prisma.js';

export type PlatformLivestockStats = {
  totals: {
    all: number;
    active: number;
    archived: number;
  };
  bySpecies: Array<{ species: string; count: number }>;
  byPurpose: Array<{ purpose: string; count: number }>;
  byHealthStatus: Array<{ healthStatus: string; count: number }>;
  healthRecordsLast30Days: number;
  vaccinationsPending: number;
  recentRegistrations: Array<{ date: string; count: number }>;
};

export async function adminGetPlatformLivestockStats(): Promise<PlatformLivestockStats> {
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - 30);
  since.setUTCHours(0, 0, 0, 0);

  const [totalAll, totalActive, speciesRows, kindGroups, healthRecordsCount, vaccinationsPending, recentByDay] =
    await Promise.all([
      prisma.animal.count({ where: { deletedAt: null } }),
      prisma.animal.count({ where: { deletedAt: null, status: 'ACTIVE' } }),
      prisma.animal.findMany({
        where: { deletedAt: null, status: 'ACTIVE' },
        select: { species: { select: { code: true } } },
      }),
      prisma.animal.groupBy({
        by: ['kind'],
        _count: { _all: true },
        where: { deletedAt: null, status: 'ACTIVE' },
      }),
      prisma.healthEvent.count({ where: { createdAt: { gte: since }, animalId: { not: null } } }),
      prisma.vaccineRecord.count({
        where: { animalId: { not: null }, status: { not: 'COMPLETED' }, scheduledDate: { lte: new Date() } },
      }),
      prisma.animal.findMany({
        where: { createdAt: { gte: since }, deletedAt: null },
        select: { createdAt: true },
      }),
    ]);
  const speciesCounts = new Map<string, number>();
  for (const r of speciesRows) speciesCounts.set(r.species.code, (speciesCounts.get(r.species.code) ?? 0) + 1);

  const recentRegistrationsMap = new Map<string, number>();
  for (const row of recentByDay) {
    const date = row.createdAt.toISOString().slice(0, 10);
    recentRegistrationsMap.set(date, (recentRegistrationsMap.get(date) ?? 0) + 1);
  }

  return {
    totals: {
      all: totalAll,
      active: totalActive,
      archived: totalAll - totalActive,
    },
    bySpecies: [...speciesCounts.entries()].map(([species, count]) => ({ species, count })),
    // The registry has two kinds (LARGE / PET) in place of the old purpose field.
    byPurpose: kindGroups.map((g) => ({ purpose: g.kind, count: g._count._all })),
    // Health status is no longer stored on the animal.
    byHealthStatus: [],
    healthRecordsLast30Days: healthRecordsCount,
    vaccinationsPending,
    recentRegistrations: [...recentRegistrationsMap.entries()].map(([date, count]) => ({
      date,
      count,
    })),
  };
}
