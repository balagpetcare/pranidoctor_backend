import { getPrisma } from '../../shared/database/prisma.js';

type FormulaSnapshot = { savedAt?: string | null; detail?: { animalId: string; stage?: string }[]; formula?: {
  animals?: { animalId: string }[]; mix?: { code: string }[]; roughageTotals?: { code: string }[];
} | null };

/** Only use a saved formula for animals whose section, stage and recorded inputs are still current. */
export async function eligibleFormulaAnimals(customerId: string, farmId: string, stages: readonly string[], saved: FormulaSnapshot | null): Promise<Set<string>> {
  if (!saved?.savedAt || !saved.detail?.length || !saved.formula?.animals?.length) return new Set();
  const included = new Set(saved.formula.animals.map((a) => a.animalId));
  const detail = saved.detail.filter((d) => included.has(d.animalId));
  const at = new Date(saved.savedAt);
  if (!Number.isFinite(at.getTime())) return new Set();
  const db = getPrisma();
  const library = await db.setting.findUnique({ where: { key: `feed.farm-list:${customerId}` }, select: { valueJson: true } });
  const list = library?.valueJson as { codes?: string[]; custom?: { code: string }[]; unavailable?: string[] } | null;
  if (!list) return new Set();
  const allowed = new Set([...(list.codes ?? []), ...(list.custom ?? []).map((c) => c.code)]);
  for (const code of list.unavailable ?? []) allowed.delete(code);
  const feeds = [...(saved.formula.mix ?? []), ...(saved.formula.roughageTotals ?? [])];
  if (feeds.some((f) => !f.code.startsWith('PD_') && !allowed.has(f.code))) return new Set();
  const animals = await db.animal.findMany({ where: { ownerId: customerId, farmId, status: 'ACTIVE', deletedAt: null,
    id: { in: [...included] }, stage: { in: [...stages] } }, select: { id: true, stage: true, stageSince: true } });
  const stageById = new Map(detail.map((d) => [d.animalId, d.stage]));
  const current = animals.filter((a) => a.stage === stageById.get(a.id) &&
    (!a.stageSince || a.stageSince.toISOString().slice(0, 10) <= at.toISOString().slice(0, 10)));
  const ids = current.map((a) => a.id);
  if (!ids.length || ids.length !== included.size) return new Set();
  const changed = await changedAnimalInputs(customerId, ids, at);
  // A shared mix was optimized for the whole group; require a fresh calculation when any member changes.
  return changed.size ? new Set() : new Set(ids);
}

export async function changedAnimalInputs(customerId: string, ids: string[], at: Date): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const db = getPrisma();
  const [milk, weights, measurements, stagesChanged, repro] = await Promise.all([
    db.milkRecord.findMany({ where: { animalId: { in: ids }, updatedAt: { gt: at } }, select: { animalId: true } }),
    db.weightRecord.findMany({ where: { animalId: { in: ids }, updatedAt: { gt: at } }, select: { animalId: true } }),
    db.animalMeasurement.findMany({ where: { animalId: { in: ids }, createdAt: { gt: at } }, select: { animalId: true } }),
    db.animalStageEvent.findMany({ where: { animalId: { in: ids }, createdAt: { gt: at }, deletedAt: null }, select: { animalId: true } }),
    db.livestockAuditLog.findMany({ where: { customerId, entityType: 'FARM_ANIMAL_REPRODUCTION', entityId: { in: ids }, createdAt: { gt: at } }, select: { entityId: true } }),
  ]);
  const changed = new Set([...milk, ...weights, ...measurements, ...stagesChanged].map((x) => x.animalId));
  for (const r of repro) if (r.entityId) changed.add(r.entityId);
  return changed;
}
