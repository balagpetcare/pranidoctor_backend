/**
 * "আমার পশু" list: one compact health / ration signal per animal, for the whole herd in two queries
 * (so a farmer with 100-200 animals can see which ones need attention without opening each).
 * Vaccine / deworming due dates are NOT included here (they need each animal's full care plan).
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { todayKey } from '../vaccination/flock-age.rules.js';

import { DEFAULT_CHECKIN_POLICY, healthSignalFrom } from './checkin.rules.js';

export interface AnimalAttention {
  animalId: string;
  /** SICK | WATCH | WELL | UNKNOWN (UNKNOWN = no fresh report; never guessed as well) */
  health: string;
  checkinDay: string | null;
  hasRation: boolean;
  rationKind: string | null;
}

export async function getHerdAttention(customerId: string, now: Date = new Date()): Promise<AnimalAttention[]> {
  const prisma = getPrisma();
  const animals = await prisma.animal.findMany({ where: { ownerId: customerId, deletedAt: null, status: 'ACTIVE' }, select: { id: true } });
  if (animals.length === 0) return [];
  const ids = animals.map((a) => a.id);
  const today = todayKey(now);
  const since = new Date(now.getTime() - (DEFAULT_CHECKIN_POLICY.freshDays + 3) * 86_400_000);
  const [checkins, plans] = await Promise.all([
    prisma.animalDailyCheckin.findMany({
      where: { animalId: { in: ids }, createdAt: { gte: since } },
      orderBy: { dayKey: 'desc' },
      select: { animalId: true, dayKey: true, status: true },
    }),
    prisma.feedRationPlan.findMany({ where: { customerId, status: 'ACTIVE', animalId: { in: ids } }, select: { animalId: true, kind: true } }),
  ]);
  const latest = new Map<string, { dayKey: string; status: string }>();
  for (const c of checkins) if (!latest.has(c.animalId)) latest.set(c.animalId, { dayKey: c.dayKey, status: c.status });
  const plan = new Map<string, string | null>();
  for (const p of plans) if (p.animalId && !plan.has(p.animalId)) plan.set(p.animalId, p.kind ?? null);
  return ids.map((animalId) => {
    const l = latest.get(animalId) ?? null;
    return {
      animalId,
      health: healthSignalFrom(l as Parameters<typeof healthSignalFrom>[0], today),
      checkinDay: l?.dayKey ?? null,
      hasRation: plan.has(animalId),
      rationKind: plan.get(animalId) ?? null,
    };
  });
}
