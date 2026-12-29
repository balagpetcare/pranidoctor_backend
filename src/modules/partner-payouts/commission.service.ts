import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { speciesGroup } from '../service-flow/policy.rules.js';

import { checkRuleInput, pickRule, type RuleLike } from './payout.rules.js';
import { audit, dec, num, type Actor } from './payout.shared.js';

import type { CommissionRule } from '../../generated/prisma/index.js';

const toRule = (r: CommissionRule): RuleLike & { note: string | null; createdAt: Date } => ({
  id: r.id,
  providerKind: r.providerKind,
  providerId: r.providerId,
  offeringId: r.offeringId,
  deliveryMode: r.deliveryMode,
  speciesGroup: r.speciesGroup,
  platformPct: r.platformPct === null ? null : num(r.platformPct),
  platformFlatBdt: r.platformFlatBdt === null ? null : num(r.platformFlatBdt),
  processingPct: num(r.processingPct),
  minFeeBdt: r.minFeeBdt === null ? null : num(r.minFeeBdt),
  validFrom: r.validFrom,
  validTo: r.validTo,
  note: r.note,
  createdAt: r.createdAt,
});

/** The admin rule that applies to a booking, or null when the service policy should be used. */
export async function ruleForRequest(serviceRequestId: string, at: Date = new Date()): Promise<RuleLike | null> {
  const prisma = getPrisma();
  const [req, rules] = await Promise.all([
    prisma.serviceRequest.findUnique({
      where: { id: serviceRequestId },
      select: { assignedDoctorId: true, assignedTechnicianId: true, offeringId: true, deliveryMode: true, species: true },
    }),
    prisma.commissionRule.findMany({ where: { validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gt: at } }] } }),
  ]);
  if (!req || rules.length === 0) return null;
  const providerKind = req.assignedDoctorId ? 'DOCTOR' : req.assignedTechnicianId ? 'AI_TECHNICIAN' : null;
  return pickRule(rules.map(toRule), {
    providerKind,
    providerId: req.assignedDoctorId ?? req.assignedTechnicianId ?? null,
    offeringId: req.offeringId,
    deliveryMode: req.deliveryMode,
    speciesGroup: req.species ? speciesGroup(req.species) : null,
  }, at);
}

export async function listRules(): Promise<ReturnType<typeof toRule>[]> {
  const rows = await getPrisma().commissionRule.findMany({ orderBy: [{ validFrom: 'desc' }], take: 200 });
  return rows.map(toRule);
}

export type RuleInput = {
  providerKind: 'DOCTOR' | 'AI_TECHNICIAN' | null;
  providerId: string | null;
  offeringId: string | null;
  deliveryMode: string | null;
  speciesGroup: 'pet' | 'livestock' | null;
  platformPct: number | null;
  platformFlatBdt: number | null;
  processingPct: number;
  minFeeBdt: number | null;
  validFrom: Date;
  note: string | null;
};

/** New rates apply only from a future time, so a payment already made never changes. */
export async function createRule(actor: Actor, input: RuleInput, now: Date = new Date()): Promise<FlowResult<{ id: string }>> {
  const problem = checkRuleInput(input);
  if (problem) return fail(422, 'VALIDATION_ERROR', problem);
  if (input.validFrom.getTime() < now.getTime() - 60_000) return fail(422, 'VALIDATION_ERROR', 'নতুন হার সামনের সময় থেকে চালু করতে হবে।');
  const row = await getPrisma().$transaction(async (tx) => {
    const created = await tx.commissionRule.create({
      data: {
        providerKind: input.providerKind,
        providerId: input.providerId,
        offeringId: input.offeringId,
        deliveryMode: input.deliveryMode,
        speciesGroup: input.speciesGroup,
        platformPct: input.platformPct === null ? null : dec(input.platformPct),
        platformFlatBdt: input.platformFlatBdt === null ? null : dec(input.platformFlatBdt),
        processingPct: dec(input.processingPct),
        minFeeBdt: input.minFeeBdt === null ? null : dec(input.minFeeBdt),
        validFrom: input.validFrom,
        note: input.note,
        createdByAdminId: actor.id,
      },
    });
    await audit(tx, actor, 'commission.rule.create', { type: 'CommissionRule', id: created.id }, null, { ...input, validFrom: input.validFrom.toISOString() });
    return created;
  });
  return ok({ id: row.id });
}

/** Ends a rule now. Old payments keep the fee they were made with. */
export async function endRule(actor: Actor, id: string, now: Date = new Date()): Promise<FlowResult<{ id: string }>> {
  const prisma = getPrisma();
  const rule = await prisma.commissionRule.findUnique({ where: { id } });
  if (!rule) return fail(404, 'NOT_FOUND', 'নিয়ম পাওয়া যায়নি।');
  if (rule.validTo && rule.validTo.getTime() <= now.getTime()) return fail(409, 'ALREADY_ENDED', 'নিয়মটি আগেই শেষ হয়েছে।');
  const validTo = rule.validFrom.getTime() > now.getTime() ? rule.validFrom : now;
  await prisma.$transaction(async (tx) => {
    await tx.commissionRule.update({ where: { id }, data: { validTo } });
    await audit(tx, actor, 'commission.rule.end', { type: 'CommissionRule', id }, { validTo: rule.validTo?.toISOString() ?? null }, { validTo: validTo.toISOString() });
  });
  return ok({ id });
}
