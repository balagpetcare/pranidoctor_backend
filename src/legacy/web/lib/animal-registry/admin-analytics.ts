import { prisma } from "@/lib/prisma";

export type AnimalWeightAdminAnalytics = {
  period: { from: string; to: string };
  totals: {
    measurements: number;
    aiJobs: number;
    aiSucceeded: number;
    aiFailed: number;
  };
  byMethod: Array<{ method: string; count: number }>;
  avgAiConfidence: string | null;
  avgDeltaTapeVsScale: string | null;
};

/** Weight analytics over the unified registry: measurements by source and AI analysis outcomes. */
export async function getAnimalWeightAdminAnalytics(
  from: Date,
  to: Date,
): Promise<AnimalWeightAdminAnalytics> {
  const measuredAt = { gte: from, lte: to };
  const [measurementCount, bySource, aiStats, confidenceAgg, tapeRows, knownRows] = await Promise.all([
    prisma.animalMeasurement.count({ where: { measuredAt, weightKg: { not: null } } }),
    prisma.animalMeasurement.groupBy({ by: ["source"], where: { measuredAt }, _count: { id: true } }),
    prisma.animalAnalysis.groupBy({ by: ["status"], where: { createdAt: { gte: from, lte: to } }, _count: { id: true } }),
    prisma.animalMeasurement.aggregate({ where: { measuredAt, source: "AI", confidence: { not: null } }, _avg: { confidence: true } }),
    prisma.animalMeasurement.findMany({ where: { measuredAt, source: "TAPE", weightKg: { not: null } }, select: { animalId: true, weightKg: true, measuredAt: true } }),
    prisma.animalMeasurement.findMany({ where: { measuredAt, source: "KNOWN", weightKg: { not: null } }, select: { animalId: true, weightKg: true, measuredAt: true } }),
  ]);

  const aiJobs = aiStats.reduce((s, r) => s + r._count.id, 0);
  const aiSucceeded = aiStats.find((r) => r.status === "DONE")?._count.id ?? 0;
  const aiFailed = aiStats.find((r) => r.status === "FAILED")?._count.id ?? 0;

  let deltaSum = 0;
  let deltaCount = 0;
  for (const tape of tapeRows) {
    const known = knownRows.find(
      (k) => k.animalId === tape.animalId && Math.abs(k.measuredAt.getTime() - tape.measuredAt.getTime()) < 7 * 86_400_000,
    );
    if (known && tape.weightKg && known.weightKg) {
      deltaSum += Math.abs(Number(tape.weightKg) - Number(known.weightKg));
      deltaCount += 1;
    }
  }

  return {
    period: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) },
    totals: { measurements: measurementCount, aiJobs, aiSucceeded, aiFailed },
    byMethod: bySource.map((r) => ({ method: r.source, count: r._count.id })),
    avgAiConfidence: confidenceAgg._avg.confidence ? Number(confidenceAgg._avg.confidence).toFixed(4) : null,
    avgDeltaTapeVsScale: deltaCount > 0 ? (deltaSum / deltaCount).toFixed(3) : null,
  };
}
