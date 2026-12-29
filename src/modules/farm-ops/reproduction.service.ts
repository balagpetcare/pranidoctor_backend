import { createHash } from 'node:crypto';
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok } from '../service-flow/result.js';
import { todayKey } from '../vaccination/flock-age.rules.js';
import { can } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';
import { allowedStages, isStage, nextStageFor } from './stage.rules.js';
import { REPRO_EVENTS, reproductiveState, validReproDate, type ReproFact } from './reproduction.rules.js';
import { syncNextHeatReminder } from './heat-reminder.service.js';

const ENTITY = 'FARM_ANIMAL_REPRODUCTION';
type Input = ReproFact & { requestId: string; note?: string | undefined; calfId?: string | undefined };
const auditId = (animalId: string, requestId: string) => `repro-${createHash('sha256').update(JSON.stringify([animalId, requestId])).digest('hex')}`;
const forbidden = () => fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি আপনার নেই।');

export async function loadReproductiveStates(customerId: string, animalIds: string[]) {
  if (!animalIds.length) return new Map<string, ReturnType<typeof reproductiveState>>();
  const rows = await getPrisma().livestockAuditLog.findMany({ where: { customerId, entityType: ENTITY, entityId: { in: animalIds } },
    select: { entityId: true, payload: true } });
  const grouped = new Map<string, (ReproFact & { sequence: number })[]>();
  for (const row of rows) {
    if (!row.entityId) continue;
    const facts = grouped.get(row.entityId) ?? [];
    facts.push(row.payload as ReproFact & { sequence: number });
    grouped.set(row.entityId, facts);
  }
  return new Map([...grouped].map(([id, facts]) => [id, reproductiveState(facts.sort((a, b) => a.sequence - b.sequence))]));
}

export async function getReproduction(customerId: string, farmId: string, animalId: string) {
  const access = await resolveAccess(customerId, farmId);
  if (!access || !can(access.role, 'VIEW_FARM')) return forbidden();
  const db = getPrisma();
  const animal = await db.animal.findFirst({ where: { id: animalId, farmId, deletedAt: null }, select: { ownerId: true } });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'এই খামারে পশুটি নেই।');
  const rows = await db.livestockAuditLog.findMany({
    where: { customerId: animal.ownerId, entityType: ENTITY, entityId: animalId }, orderBy: { createdAt: 'asc' },
  });
  const events = rows.map((r) => ({ id: r.id, ...(r.payload as ReproFact & { note?: string; sequence?: number }) }))
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  return ok({ events, state: reproductiveState(events) });
}

/** Record an explicitly confirmed event. No pregnancy is inferred from insemination or age. */
export async function recordReproduction(customerId: string, farmId: string, animalId: string, input: Input, now = new Date()) {
  const access = await resolveAccess(customerId, farmId);
  if (!access || !can(access.role, 'SET_STAGE')) return forbidden();
  const today = todayKey(now);
  if ((input.calfId !== undefined && input.event !== 'CALVED') ||
    !(REPRO_EVENTS as readonly string[]).includes(input.event) || !validReproDate(input.date, today) ||
    (input.conceptionDate !== undefined && (input.event !== 'PREGNANCY_CONFIRMED' || !validReproDate(input.conceptionDate, input.date))))
    return fail(422, 'INVALID_EVENT', 'ঘটনার তথ্য বা তারিখ সঠিক নয়।');
  const db = getPrisma();
  const result = await db.$transaction(async (tx) => {
    const animal = await tx.animal.findFirst({ where: { id: animalId, farmId, status: 'ACTIVE', deletedAt: null },
      select: { ownerId: true, sex: true, stage: true, stageSince: true, dateOfBirth: true } });
    if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'সক্রিয় প্রাণী পাওয়া যায়নি।');
    if (animal.sex !== 'FEMALE') return fail(422, 'SEX_NOT_ALLOWED', 'মেয়ে প্রাণীর প্রজনন তথ্য প্রয়োজন।');
    if ((animal.dateOfBirth && input.date < animal.dateOfBirth.toISOString().slice(0, 10)) ||
      (input.conceptionDate && animal.dateOfBirth && input.conceptionDate < animal.dateOfBirth.toISOString().slice(0, 10)) ||
      (animal.stage === 'CALF' && input.event !== 'MILKING_STARTED'))
      return fail(422, 'EVENT_NOT_ALLOWED', 'প্রাণীর বয়স বা শ্রেণির সঙ্গে ঘটনাটি মেলে না।');
    // Serialize events for this animal across worker/API instances.
    const lock = await tx.animal.updateMany({ where: { id: animalId, farmId, stage: animal.stage, status: 'ACTIVE', sex: 'FEMALE', deletedAt: null }, data: { updatedAt: now } });
    if (!lock.count) return fail(409, 'ANIMAL_CHANGED', 'প্রাণীর তথ্য বদলেছে।');
    const id = auditId(animalId, input.requestId);
    const payload = { event: input.event, date: input.date, ...(input.conceptionDate ? { conceptionDate: input.conceptionDate } : {}),
      ...(input.note ? { note: input.note } : {}), ...(input.calfId ? { calfId: input.calfId } : {}), actorCustomerId: customerId };
    const duplicate = await tx.livestockAuditLog.findUnique({ where: { id } });
    if (duplicate) {
      const prior = duplicate.payload as typeof payload;
      if (duplicate.customerId !== animal.ownerId || prior.event !== payload.event || prior.date !== payload.date ||
        prior.conceptionDate !== payload.conceptionDate || prior.note !== payload.note || prior.calfId !== payload.calfId || prior.actorCustomerId !== customerId)
        return fail(409, 'REQUEST_ID_CONFLICT', 'একই অনুরোধ নম্বরে ভিন্ন তথ্য এসেছে।');
      return ok({ id, duplicate: true });
    }
    if (input.calfId) {
      if (input.calfId === animalId) return fail(422, 'INVALID_CALF', 'বাছুরের তথ্য সঠিক নয়।');
      const calf = await tx.animal.findFirst({ where: { id: input.calfId, farmId, ownerId: animal.ownerId, status: 'ACTIVE', deletedAt: null },
        select: { stage: true, dateOfBirth: true, dobIsApproximate: true } });
      if (!calf || (calf.stage !== null && calf.stage !== 'CALF') ||
        (calf.dateOfBirth && !calf.dobIsApproximate && calf.dateOfBirth.toISOString().slice(0, 10) !== input.date))
        return fail(422, 'INVALID_CALF', 'এই ঘটনার জন্য বাছুরের তথ্য সঠিক নয়।');
      const locked = await tx.animal.updateMany({ where: { id: input.calfId, farmId, ownerId: animal.ownerId, deletedAt: null }, data: { updatedAt: now } });
      if (!locked.count) return fail(409, 'ANIMAL_CHANGED', 'প্রাণীর তথ্য বদলেছে।');
      const linked = await tx.livestockAuditLog.findFirst({ where: { customerId: animal.ownerId, entityType: ENTITY,
        payload: { path: ['calfId'], equals: input.calfId } }, select: { id: true } });
      if (linked) return fail(409, 'CALF_ALREADY_LINKED', 'বাছুরটি আগেই যুক্ত আছে।');
    }
    const rows = await tx.livestockAuditLog.findMany({ where: { customerId: animal.ownerId, entityType: ENTITY, entityId: animalId }, orderBy: { createdAt: 'asc' } });
    const facts = rows.map((r) => r.payload as ReproFact & { sequence?: number }).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
    if (facts.length && input.date < facts[facts.length - 1]!.date)
      return fail(409, 'EVENT_OUT_OF_ORDER', 'সর্বশেষ প্রজনন ঘটনার আগের তারিখ দেওয়া যাবে না।');
    const next = input.event === 'CALVED' || input.event === 'DRY_OFF'
      ? nextStageFor(isStage(animal.stage) ? animal.stage : null, input.event === 'CALVED' ? 'CALVED' : 'DRIED_OFF', null) : null;
    if (next && animal.stageSince && input.date < animal.stageSince.toISOString().slice(0, 10))
      return fail(409, 'EVENT_OUT_OF_ORDER', 'বর্তমান শ্রেণির আগের তারিখ দেওয়া যাবে না।');
    if ((input.event === 'CALVED' || input.event === 'DRY_OFF') && !next)
      return fail(422, 'EVENT_NOT_ALLOWED', 'বর্তমান শ্রেণিতে ঘটনাটি প্রযোজ্য নয়।');
    if (next) {
      const age = animal.dateOfBirth ? Math.floor((now.getTime() - animal.dateOfBirth.getTime()) / (30.4375 * 86400000)) : null;
      if (!allowedStages('FEMALE', age).includes(next)) return fail(422, 'STAGE_NOT_ALLOWED', 'বয়স অনুযায়ী শ্রেণি সঠিক নয়।');
      await tx.animal.update({ where: { id: animalId }, data: { stage: next, stageSince: new Date(`${input.date}T00:00:00Z`) } });
      await tx.animalStageEvent.create({ data: { animalId, stage: next, fromStage: animal.stage,
        setOn: new Date(`${input.date}T00:00:00Z`), source: 'OWNER', note: input.event, recordedByCustomerId: customerId } });
    }
    await tx.livestockAuditLog.create({ data: { id, customerId: animal.ownerId, action: 'LIVESTOCK_UPDATED', entityType: ENTITY, entityId: animalId, payload: { ...payload, sequence: facts.length + 1 } } });
    return ok({ id, duplicate: false, state: reproductiveState([...facts, input]) });
  });
  if (input.event === 'HEAT' && result.ok) {
    await syncNextHeatReminder({ animalId, customerUserId: customerId, heatDate: new Date(`${input.date}T00:00:00Z`) });
  }
  return result;
}
