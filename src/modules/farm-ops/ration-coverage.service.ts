/** Which stage groups have an approved (active) ration. Rations are made only by the owner; others only see the status. */
import { getPrisma } from '../../shared/database/prisma.js';
import { ok } from '../service-flow/result.js';
import { can } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';
import { fail } from '../service-flow/result.js';
import { STAGE_LABEL_BN, isStage } from './stage.rules.js';

export async function rationCoverage(customerId: string, farmId: string) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
  const prisma = getPrisma();
  const animals = await prisma.animal.findMany({ where: { farmId, deletedAt: null, status: 'ACTIVE' }, select: { id: true, stage: true } });
  // Plans belong to the farm owner's account.
  const farm = await prisma.farm.findUnique({ where: { id: farmId }, select: { customerId: true } });
  const plans = animals.length && farm
    ? await prisma.feedRationPlan.findMany({ where: { customerId: farm.customerId, status: 'ACTIVE', animalId: { in: animals.map((x) => x.id) } }, select: { animalId: true, costBdtPerDay: true } })
    : [];
  const withPlan = new Map(plans.map((p) => [p.animalId, Number(p.costBdtPerDay.toString())]));
  const groups = new Map<string, { total: number; withRation: number; costPerDayTk: number }>();
  for (const an of animals) {
    const key = isStage(an.stage) ? an.stage : 'UNSET';
    const g = groups.get(key) ?? { total: 0, withRation: 0, costPerDayTk: 0 };
    g.total += 1;
    const c = withPlan.get(an.id);
    if (c !== undefined) {
      g.withRation += 1;
      g.costPerDayTk += c;
    }
    groups.set(key, g);
  }
  const showCost = can(a.role, 'VIEW_COSTS');
  return ok({
    role: a.role,
    canMakeRation: a.role === 'OWNER',
    groups: [...groups.entries()].map(([stage, g]) => ({
      stage,
      labelBn: stage === 'UNSET' ? 'শ্রেণি ঠিক হয়নি' : STAGE_LABEL_BN[stage as keyof typeof STAGE_LABEL_BN],
      total: g.total,
      withRation: g.withRation,
      withoutRation: g.total - g.withRation,
      costPerDayTk: showCost ? Math.round(g.costPerDayTk * 100) / 100 : null,
    })),
  });
}
