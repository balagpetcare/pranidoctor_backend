import { Prisma } from '../../../generated/prisma/index.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import { mergeWeightConfig, validateWeightConfig, type WeightConfig, type WeightPoint, type WeightSource } from '../core/index.js';

import type { WeightStore } from './animal-weight.service.js';

const SETTING_KEY = 'animal.weight.config';
/** Only these sources count as a confirmed weight. Owner "ESTIMATE" rows are never used. */
const CONFIRMED_SOURCES: WeightSource[] = ['TAPE', 'KNOWN', 'AI'];

export async function getWeightConfig(): Promise<WeightConfig> {
  const row = await getPrisma().setting.findUnique({ where: { key: SETTING_KEY } });
  return mergeWeightConfig((row?.valueJson ?? null) as Partial<WeightConfig> | null);
}

export type SaveResult = { ok: true; data: WeightConfig } | { ok: false; httpStatus: number; code: string; message: string };

export async function saveWeightConfig(patch: Partial<WeightConfig>): Promise<SaveResult> {
  const current = await getWeightConfig();
  const merged = mergeWeightConfig({ ...current, ...patch, validityDays: { ...current.validityDays, ...(patch.validityDays ?? {}) } });
  const problems = validateWeightConfig(merged);
  if (problems.length > 0) return { ok: false, httpStatus: 422, code: 'INVALID_CONFIG', message: problems.join('; ') };
  const json = merged as unknown as Prisma.InputJsonValue;
  await getPrisma().setting.upsert({ where: { key: SETTING_KEY }, create: { key: SETTING_KEY, valueJson: json }, update: { valueJson: json } });
  return { ok: true, data: merged };
}

const toPoint = (r: { id: string; weightKg: Prisma.Decimal | null; source: string; measuredAt: Date; heartGirthCm: Prisma.Decimal | null; bodyLengthCm: Prisma.Decimal | null }): WeightPoint => ({
  id: r.id,
  kg: Number(r.weightKg),
  source: r.source as WeightSource,
  measuredAt: r.measuredAt,
  heartGirthCm: r.heartGirthCm === null ? null : Number(r.heartGirthCm),
  bodyLengthCm: r.bodyLengthCm === null ? null : Number(r.bodyLengthCm),
});

export function createPrismaWeightStore(): WeightStore {
  const prisma = getPrisma();
  const animalSelect = { id: true, species: { select: { code: true } } } as const;
  return {
    getConfig: getWeightConfig,
    async getOwnedAnimal(customerId, animalId) {
      const a = await prisma.animal.findFirst({ where: { id: animalId, ownerId: customerId, deletedAt: null }, select: animalSelect });
      return a ? { id: a.id, speciesCode: a.species.code } : null;
    },
    async getAnimal(animalId) {
      const a = await prisma.animal.findFirst({ where: { id: animalId, deletedAt: null }, select: animalSelect });
      return a ? { id: a.id, speciesCode: a.species.code } : null;
    },
    async listConfirmed(animalId, limit) {
      const rows = await prisma.animalMeasurement.findMany({
        where: { animalId, weightKg: { not: null }, source: { in: CONFIRMED_SOURCES } },
        orderBy: [{ measuredAt: 'desc' }, { createdAt: 'desc' }],
        take: limit,
      });
      return rows.map(toPoint);
    },
    async lastTape(animalId) {
      const r = await prisma.animalMeasurement.findFirst({
        where: { animalId, heartGirthCm: { not: null }, bodyLengthCm: { not: null } },
        orderBy: [{ measuredAt: 'desc' }, { createdAt: 'desc' }],
        select: { heartGirthCm: true, bodyLengthCm: true, measuredAt: true },
      });
      return r ? { heartGirthCm: Number(r.heartGirthCm), bodyLengthCm: Number(r.bodyLengthCm), measuredAt: r.measuredAt } : null;
    },
    async create(animalId, row) {
      const created = await prisma.animalMeasurement.create({
        data: { animalId, source: row.source, weightKg: row.weightKg, heartGirthCm: row.heartGirthCm, bodyLengthCm: row.bodyLengthCm, note: row.note, measuredAt: row.measuredAt },
      });
      return toPoint(created);
    },
  };
}
