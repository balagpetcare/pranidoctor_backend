import { getPrisma } from '../../../shared/database/prisma.js';

export class RiskScoringService {
  readonly name = 'RiskScoringService';

  async computeFarmRisk(customerId: string, farmRef: string) {
    const prisma = getPrisma();

    const livestock = await prisma.animal.findMany({
      where: { ownerId: customerId, farmId: farmRef, deletedAt: null, status: 'ACTIVE' },
      include: {
        species: { select: { code: true } },
        treatmentCases: { orderBy: { createdAt: 'desc' }, take: 3, select: { id: true, createdAt: true } },
        vaccineRecords: true,
        measurements: { where: { weightKg: { not: null } }, orderBy: { measuredAt: 'desc' }, take: 1 },
      },
    });

    if (livestock.length === 0) {
      return {
        herdHealthScore: 100,
        farmRiskScore: 10,
        mortalityRiskAvg: 0,
        factors: [{ factor: 'no_livestock', impact: 0 }],
      };
    }

    let healthSum = 0;
    let mortalitySum = 0;
    const factors: Array<{ factor: string; impact: number; detail?: string }> = [];

    for (const animal of livestock) {
      let animalHealth = 100;
      let mortalityRisk = 5;

      // A treatment case in the last 30 days counts as recent illness.
      const recentIllness = animal.treatmentCases.some(
        (c) => Date.now() - c.createdAt.getTime() < 30 * 86_400_000,
      );
      if (recentIllness) {
        animalHealth -= 10;
        mortalityRisk += 8;
        factors.push({ factor: 'recent_treatment', impact: 10, detail: animal.name ?? '' });
      }

      const overdueVaccines = animal.vaccineRecords.filter(
        (v) => v.status !== 'COMPLETED' && v.scheduledDate < new Date(),
      ).length;
      if (overdueVaccines > 0) {
        animalHealth -= overdueVaccines * 8;
        mortalityRisk += overdueVaccines * 5;
        factors.push({ factor: 'overdue_vaccine', impact: overdueVaccines * 8, detail: animal.name ?? '' });
      }

      const lastWeight = animal.measurements[0]?.weightKg;
      if (lastWeight != null && Number(lastWeight) < 50 && animal.species.code === 'COW') {
        mortalityRisk += 5;
      }

      healthSum += Math.max(0, animalHealth);
      mortalitySum += Math.min(100, mortalityRisk);
    }

    const herdHealthScore = Math.round(healthSum / livestock.length);
    const mortalityRiskAvg = Math.round((mortalitySum / livestock.length) * 10) / 10;

    const outbreak = await prisma.regionalOutbreakSignal.findFirst({
      where: { effectiveDate: { lte: new Date() } },
      orderBy: { effectiveDate: 'desc' },
    });
    let outbreakPenalty = 0;
    if (outbreak && outbreak.riskIndex > 50) {
      outbreakPenalty = Math.round(outbreak.riskIndex * 0.2);
      factors.push({ factor: 'regional_outbreak', impact: outbreakPenalty, detail: outbreak.diseaseSlug });
    }

    const farmRiskScore = Math.min(
      100,
      Math.max(0, 100 - herdHealthScore + outbreakPenalty + Math.round(mortalityRiskAvg * 0.3)),
    );

    const snapshot = await prisma.farmRiskSnapshot.create({
      data: {
        customerId,
        farmRef,
        herdHealthScore,
        farmRiskScore,
        mortalityRiskAvg,
        factorsJson: factors,
      },
    });

    return {
      snapshotId: snapshot.id,
      herdHealthScore,
      farmRiskScore,
      mortalityRiskAvg,
      factors,
      computedAt: snapshot.computedAt.toISOString(),
    };
  }

  async getLatestSnapshot(customerId: string, farmRef: string) {
    const prisma = getPrisma();
    return prisma.farmRiskSnapshot.findFirst({
      where: { customerId, farmRef },
      orderBy: { computedAt: 'desc' },
    });
  }
}

let service: RiskScoringService | null = null;

export function getRiskScoringService(): RiskScoringService {
  if (!service) service = new RiskScoringService();
  return service;
}
