/** Animal history service — reads every source for one animal and hands the rows to the pure builder. Read-only. */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import { buildHistory, countByKind, type HistoryEvent, type HistoryKind, type HistoryRows } from './history.rules.js';

export interface AnimalHistoryView {
  animalId: string;
  events: HistoryEvent[];
  counts: Record<HistoryKind, number>;
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export async function getAnimalHistory(customerId: string, animalId: string): Promise<FlowResult<AnimalHistoryView>> {
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({ where: { id: animalId, ownerId: customerId, deletedAt: null }, select: { id: true, name: true, createdAt: true } });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'প্রাণী পাওয়া যায়নি।');

  const [measurements, batchWeights, vaccines, deworms, rations, checkins] = await Promise.all([
    prisma.animalMeasurement.findMany({ where: { animalId }, orderBy: { measuredAt: 'desc' }, take: 200 }),
    prisma.weightRecord.findMany({ where: { animalId }, orderBy: { recordedAt: 'desc' }, take: 200 }),
    prisma.vaccinationEvent.findMany({ where: { subjectKind: 'ANIMAL', subjectId: animalId, deletedAt: null }, orderBy: { administeredOn: 'desc' }, take: 200, include: { disease: { select: { nameBn: true } }, product: { select: { brandNameBn: true } } } }),
    prisma.dewormEvent.findMany({ where: { subjectKind: 'ANIMAL', subjectId: animalId, deletedAt: null }, orderBy: { administeredOn: 'desc' }, take: 200, include: { target: { select: { nameBn: true } }, product: { select: { brandNameBn: true } } } }),
    prisma.feedRationPlan.findMany({ where: { animalId, customerId }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, createdAt: true, selectedTier: true, costBdtPerDay: true, versionNo: true, source: true, kind: true, packageKey: true, ration: true, meta: true } }),
    prisma.animalDailyCheckin.findMany({ where: { animalId }, orderBy: { dayKey: 'desc' }, take: 120 }),
  ]);

  const rows: HistoryRows = {
    animal,
    measurements: measurements.map((m) => ({ id: m.id, source: m.source, weightKg: num(m.weightKg), heartGirthCm: num(m.heartGirthCm), bodyLengthCm: num(m.bodyLengthCm), measuredAt: m.measuredAt, note: m.note })),
    batchWeights: batchWeights.map((b) => ({ id: b.id, weightKg: Number(b.weightKg), recordedAt: b.recordedAt, method: b.method, note: b.note })),
    vaccines: vaccines.map((v) => ({ id: v.id, administeredOn: v.administeredOn, diseaseBn: v.disease.nameBn, productBn: v.product?.brandNameBn ?? null, doseNo: v.doseNo, doseText: v.doseText, batchNo: v.batchNo, source: v.source, verification: v.verification, byName: v.administeredByName, notes: v.notes })),
    deworms: deworms.map((d) => ({ id: d.id, administeredOn: d.administeredOn, targetBn: d.target.nameBn, productBn: d.product?.brandNameBn ?? null, typedName: d.ownerTypedName, weightKg: num(d.weightKg), doseText: d.doseText, source: d.source, verification: d.verification, byName: d.administeredByName, notes: d.notes })),
    rations: rations.map((r) => {
      const lines = (r.ration as { lines?: { nameBn?: unknown }[] } | null)?.lines ?? [];
      const emergency = (r.meta as { emergencyChange?: { reason?: unknown; noteBn?: unknown } } | null)?.emergencyChange;
      return {
        id: r.id,
        createdAt: r.createdAt,
        selectedTier: r.selectedTier,
        costBdtPerDay: Number(r.costBdtPerDay),
        versionNo: r.versionNo,
        source: r.source,
        kind: r.kind,
        packageKey: r.packageKey,
        lineNames: lines.map((l) => (typeof l.nameBn === 'string' ? l.nameBn : '')).filter(Boolean),
        emergency: emergency && typeof emergency.reason === 'string' ? { reason: emergency.reason, ...(typeof emergency.noteBn === 'string' ? { noteBn: emergency.noteBn } : {}) } : null,
      };
    }),
    checkins: checkins.map((c) => ({ id: c.id, dayKey: c.dayKey, status: c.status, signs: c.signs, note: c.note, updatedAt: c.updatedAt })),
  };
  const events = buildHistory(rows);
  return ok({ animalId, events, counts: countByKind(events) });
}
