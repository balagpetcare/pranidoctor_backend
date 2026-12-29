/**
 * Drug-class rotation for the deworming suggestion engine.
 *
 * `suggestProducts()` (product.service.ts) already returns the full set of eligible, verified,
 * brand-priority-ranked products for a target + group + animal state. Rotation does NOT change
 * that set or its safety filtering at all — it only reorders it, floating the animal's next
 * rotation-cycle drug class to the top when that class is present among the already-eligible
 * products. If the preferred class has no eligible product right now (out of stock in the shop,
 * or unsafe for this animal's state), the next class in the cycle is tried, and so on; if nothing
 * in the whole cycle matches, the original (unrotated) order is kept unchanged — the farmer is
 * never shown fewer options because of rotation.
 *
 * A target + species family with no rotation plan authored behaves exactly as before this
 * feature existed (fully opt-in, additive).
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { keyFromDbDate } from '../vaccination/flock-age.rules.js';
import type { SubjectKind } from '../vaccination/subject.adapter.js';

import { nextRotationStep, rotationWalkOrder, type RotationStep } from './deworm.rotation.rules.js';
import { speciesFamilyOf } from './deworm.sponsor.rules.js';
import type { DewormProductView } from './product.service.js';

export interface RotationPlanStepInput {
  stepNo: number;
  drugClass: string;
}

export interface RotationPlanView {
  id: string;
  targetCode: string;
  speciesFamily: string;
  isActive: boolean;
  noteInternal: string | null;
  steps: RotationPlanStepInput[];
}

async function targetIdFor(targetCode: string): Promise<string | null> {
  const t = await getPrisma().dewormTarget.findUnique({ where: { code: targetCode }, select: { id: true } });
  return t?.id ?? null;
}

// ── admin CRUD ────────────────────────────────────────────────────────────────

export async function listRotationPlans(): Promise<RotationPlanView[]> {
  const rows = await getPrisma().dewormRotationPlan.findMany({
    include: { target: { select: { code: true } }, steps: { orderBy: { stepNo: 'asc' } } },
    orderBy: [{ target: { code: 'asc' } }, { speciesFamily: 'asc' }],
  });
  return rows.map((r) => ({
    id: r.id,
    targetCode: r.target.code,
    speciesFamily: r.speciesFamily,
    isActive: r.isActive,
    noteInternal: r.noteInternal,
    steps: r.steps.map((s) => ({ stepNo: s.stepNo, drugClass: s.drugClass })),
  }));
}

export async function getRotationPlan(targetCode: string, speciesFamily: string): Promise<RotationPlanView | null> {
  const targetId = await targetIdFor(targetCode);
  if (!targetId) return null;
  const r = await getPrisma().dewormRotationPlan.findUnique({
    where: { targetId_speciesFamily: { targetId, speciesFamily } },
    include: { steps: { orderBy: { stepNo: 'asc' } } },
  });
  if (!r) return null;
  return { id: r.id, targetCode, speciesFamily, isActive: r.isActive, noteInternal: r.noteInternal, steps: r.steps.map((s) => ({ stepNo: s.stepNo, drugClass: s.drugClass })) };
}

/** Replaces all steps for this (target, species family) plan in one transaction. Creates the plan row if it does not exist yet. */
export async function saveRotationPlan(targetCode: string, speciesFamily: string, steps: RotationPlanStepInput[], actorId: string, noteInternal?: string | null): Promise<FlowResult<{ id: string }>> {
  const targetId = await targetIdFor(targetCode);
  if (!targetId) return fail(404, 'TARGET_NOT_FOUND', 'এই টার্গেট পাওয়া যায়নি।');
  const seen = new Set<number>();
  for (const s of steps) {
    if (!s.drugClass.trim()) return fail(400, 'STEP_INVALID', 'প্রতিটা স্টেপে ওষুধ-শ্রেণি দিতে হবে।');
    if (seen.has(s.stepNo)) return fail(400, 'STEP_DUPLICATE_ORDER', 'একই ক্রম নম্বর দুইবার দেওয়া যাবে না।');
    seen.add(s.stepNo);
  }
  const prisma = getPrisma();
  const planId = await prisma.$transaction(async (tx) => {
    const plan = await tx.dewormRotationPlan.upsert({
      where: { targetId_speciesFamily: { targetId, speciesFamily } },
      create: { targetId, speciesFamily, noteInternal: noteInternal ?? null, updatedByUserId: actorId },
      update: { noteInternal: noteInternal ?? null, updatedByUserId: actorId },
    });
    await tx.dewormRotationStep.deleteMany({ where: { planId: plan.id } });
    if (steps.length > 0) {
      await tx.dewormRotationStep.createMany({ data: steps.map((s) => ({ planId: plan.id, stepNo: s.stepNo, drugClass: s.drugClass.trim() })) });
    }
    return plan.id;
  });
  return ok({ id: planId });
}

export async function deleteRotationPlan(id: string): Promise<FlowResult<{ id: string }>> {
  await getPrisma().dewormRotationPlan.delete({ where: { id } }).catch(() => null);
  return ok({ id });
}

/** Drug classes seen on verified, active products for this target + species family — candidates for authoring steps. */
export async function rotationCandidateClasses(targetCode: string, speciesFamily: string): Promise<string[]> {
  const prisma = getPrisma();
  const [products, groups] = await Promise.all([
    prisma.dewormProduct.findMany({
      where: { verification: 'VERIFIED', isActive: true, targetCodes: { has: targetCode }, drugClass: { not: null } },
      select: { drugClass: true, groupCodes: true },
    }),
    prisma.vaccinationGroup.findMany({ select: { code: true, speciesCode: true } }),
  ]);
  const familyOfGroup = new Map(groups.map((g) => [g.code, speciesFamilyOf(g.speciesCode)]));
  const classes = new Set<string>();
  for (const p of products) {
    if (!p.drugClass) continue;
    if (p.groupCodes.some((g) => familyOfGroup.get(g) === speciesFamily)) classes.add(p.drugClass);
  }
  return [...classes].sort((a, b) => a.localeCompare(b));
}

// ── suggestion-time reordering ───────────────────────────────────────────────

/**
 * Reorders an already-eligible, already-ranked product list so the animal's next rotation-cycle
 * drug class comes first (if any eligible product in that class is present). Returns the list
 * unchanged, in the same order, if no rotation plan exists for this target + species family.
 */
export async function applyRotation(targetCode: string, speciesFamily: string, kind: SubjectKind, subjectId: string, list: DewormProductView[]): Promise<DewormProductView[]> {
  if (list.length === 0) return list;
  const targetId = await targetIdFor(targetCode);
  if (!targetId) return list;
  const plan = await getPrisma().dewormRotationPlan.findUnique({
    where: { targetId_speciesFamily: { targetId, speciesFamily } },
    include: { steps: { orderBy: { stepNo: 'asc' } } },
  });
  if (!plan || !plan.isActive || plan.steps.length === 0) return list;
  const steps: RotationStep[] = plan.steps.map((s) => ({ stepNo: s.stepNo, drugClass: s.drugClass }));

  const events = await getPrisma().dewormEvent.findMany({
    where: { subjectKind: kind, subjectId, targetId, deletedAt: null, product: { drugClass: { not: null } } },
    select: { administeredOn: true, product: { select: { drugClass: true } } },
  });
  const history = events.map((e) => ({ administeredOnKey: keyFromDbDate(e.administeredOn), drugClass: e.product?.drugClass ?? null }));

  const preferred = nextRotationStep(history, steps);
  if (!preferred) return list;

  for (const step of rotationWalkOrder(steps, preferred)) {
    const matched = list.filter((p) => p.drugClass === step.drugClass);
    if (matched.length > 0) {
      const rest = list.filter((p) => p.drugClass !== step.drugClass);
      return [...matched, ...rest];
    }
  }
  // Nothing in the whole cycle matches what's eligible right now — keep the original order; never hide anything.
  return list;
}
