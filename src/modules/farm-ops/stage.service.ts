/**
 * Farm animals by production stage: list (any member), set stage (owner; managers/workers go through the approval
 * queue in a later phase), confirm the system's suggestions, hide a wrong entry ("ভুল ছিল").
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok } from '../service-flow/result.js';
import { keyFromDbDate, todayKey } from '../vaccination/flock-age.rules.js';
import { can } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';
import {
  allowedStages,
  isStage,
  suggestStage,
  suggestionReasonBn,
  type Stage,
} from './stage.rules.js';

const NOT_FOUND = () => fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
const FORBIDDEN = () => fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি আপনার নেই।');
const toDate = (key: string): Date => new Date(`${key}T00:00:00.000Z`);

function ageMonths(dob: Date | null, now: Date): number | null {
  if (!dob) return null;
  const m =
    (now.getUTCFullYear() - dob.getUTCFullYear()) * 12 + (now.getUTCMonth() - dob.getUTCMonth());
  return m < 0 ? null : m;
}

export interface FarmAnimalRow {
  photoUrl: string | null;
  allowedStages: Stage[];
  id: string;
  name: string;
  tagNumber: string | null;
  sex: string;
  ageMonths: number | null;
  shedId: string | null;
  stage: Stage | null;
  /** Only filled when stage is not set yet. */
  suggestedStage: Stage | null;
  /** Why the stage is suggested (Bengali), null when there is no suggestion. */
  suggestionReasonBn: string | null;
}

export async function listFarmAnimals(customerId: string, farmId: string, now: Date = new Date()) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'VIEW_FARM')) return FORBIDDEN();
  const prisma = getPrisma();
  const animals = await prisma.animal.findMany({
    where: { farmId, deletedAt: null, status: 'ACTIVE' },
    select: {
      id: true,
      name: true,
      tagNumber: true,
      sex: true,
      dateOfBirth: true,
      shedId: true,
      stage: true,
      photos: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true, mediaAssetId: true } },
    },
    orderBy: { createdAt: 'asc' },
    take: 1000,
  });
  const farm = await prisma.farm.findUnique({ where: { id: farmId }, select: { subType: true } });
  const sectionPurpose: 'FATTENING' | 'DAIRY' | null =
    farm?.subType === 'CATTLE_FATTENING'
      ? 'FATTENING'
      : farm?.subType === 'CATTLE_DAIRY'
        ? 'DAIRY'
        : null;
  const ids = animals.map((x) => x.id);
  const [fat, milk] = ids.length
    ? await Promise.all([
        prisma.fatteningBatchAnimal.findMany({
          where: { animalId: { in: ids }, removedAt: null },
          select: { animalId: true },
        }),
        prisma.milkRecord.groupBy({
          by: ['animalId'],
          where: { animalId: { in: ids } },
          _max: { recordedDate: true },
        }),
      ])
    : [[], []];
  const inFat = new Set(fat.map((f) => f.animalId));
  const lastMilk = new Map(milk.map((m) => [m.animalId, m._max?.recordedDate ?? null]));
  const today = todayKey(now);
  // Age-based progression is safe only for a female calf that is not in a
  // fattening batch and has not recently started producing milk. Other stage
  // changes (dry-off, close-up, calving, illness) remain explicit events.
  const autoHeifers = animals.filter((x) => {
    if (x.stage !== 'CALF' || x.sex !== 'FEMALE' || inFat.has(x.id)) return false;
    const age = ageMonths(x.dateOfBirth, now);
    if (age === null || age < 6) return false;
    const lm = lastMilk.get(x.id) ?? null;
    const days = lm
      ? Math.floor((toDate(today).getTime() - toDate(keyFromDbDate(lm)).getTime()) / 86400_000)
      : null;
    return days === null || days > 14;
  });
  if (autoHeifers.length > 0) {
    await prisma.$transaction(
      autoHeifers.map((x) =>
        prisma.animalStageEvent.create({
          data: {
            animalId: x.id,
            stage: 'HEIFER',
            fromStage: 'CALF',
            setOn: toDate(today),
            source: 'AUTO_AGE',
            note: 'বয়স ৬ মাস পূর্ণ হওয়ায় স্বয়ংক্রিয়ভাবে বকনা করা হয়েছে।',
            recordedByCustomerId: customerId,
          },
        })
      )
    );
  }
  const autoHeiferIds = new Set(autoHeifers.map((x) => x.id));
  const rows: FarmAnimalRow[] = animals.map((x) => {
    const am = ageMonths(x.dateOfBirth, now);
    const stage = autoHeiferIds.has(x.id) ? 'HEIFER' : isStage(x.stage) ? x.stage : null;
    const lm = lastMilk.get(x.id) ?? null;
    const days = lm
      ? Math.floor((toDate(today).getTime() - toDate(keyFromDbDate(lm)).getTime()) / 86400_000)
      : null;
    const facts = {
      sex: (x.sex === 'MALE' || x.sex === 'FEMALE' ? x.sex : 'UNKNOWN') as
        | 'MALE'
        | 'FEMALE'
        | 'UNKNOWN',
      ageMonths: am,
      inFatteningBatch: inFat.has(x.id),
      daysSinceMilk: days,
      sectionPurpose,
    };
    const allowed = allowedStages(facts.sex, am);
    const rawSuggested = stage ? null : suggestStage(facts);
    const suggested = rawSuggested && allowed.includes(rawSuggested) ? rawSuggested : null;
    return {
      id: x.id,
      name: x.name ?? 'নামহীন',
      tagNumber: x.tagNumber,
      sex: x.sex,
      ageMonths: am,
      shedId: x.shedId,
      stage,
      suggestedStage: suggested,
      suggestionReasonBn: suggested ? suggestionReasonBn(facts, suggested) : null,
      allowedStages: allowed,
      photoUrl: x.photos[0]
        ? (x.photos[0].url ??
          (x.photos[0].mediaAssetId ? `/api/mobile/uploads/${x.photos[0].mediaAssetId}` : null))
        : null,
    };
  });
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.stage ?? 'UNSET'] = (counts[r.stage ?? 'UNSET'] ?? 0) + 1;
  return ok({ role: a.role, animals: rows, counts });
}

async function recompute(animalId: string): Promise<void> {
  const prisma = getPrisma();
  const last = await prisma.animalStageEvent.findFirst({
    where: { animalId, deletedAt: null },
    orderBy: [{ setOn: 'desc' }, { createdAt: 'desc' }],
  });
  await prisma.animal.update({
    where: { id: animalId },
    data: { stage: last?.stage ?? null, stageSince: last?.setOn ?? null },
  });
}

export async function setAnimalStage(
  customerId: string,
  farmId: string,
  animalId: string,
  input: {
    stage: string;
    date?: string | undefined;
    note?: string | null | undefined;
    source?: 'OWNER' | 'SUGGESTION' | undefined;
  },
  now: Date = new Date()
) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'SET_STAGE')) return FORBIDDEN();
  if (!isStage(input.stage)) return fail(422, 'VALIDATION_ERROR', 'শ্রেণি সঠিক নয়');
  const dateKey = input.date ?? todayKey(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || dateKey > todayKey(now))
    return fail(422, 'VALIDATION_ERROR', 'তারিখ সঠিক নয়');
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({
    where: { id: animalId, farmId, deletedAt: null },
    select: { id: true, stage: true, sex: true, dateOfBirth: true },
  });
  if (animal) {
    const sx = animal.sex === 'MALE' || animal.sex === 'FEMALE' ? animal.sex : 'UNKNOWN';
    if (sx === 'UNKNOWN') return fail(422, 'SEX_REQUIRED', 'আগে পশুটি ষাঁড় না গাভী তা ঠিক করুন।');
    if (!allowedStages(sx, ageMonths(animal.dateOfBirth, now)).includes(input.stage))
      return fail(
        422,
        'STAGE_NOT_ALLOWED',
        sx === 'MALE'
          ? 'ষাঁড়ের জন্য এই শ্রেণি দেওয়া যায় না।'
          : 'এই পশুর জন্য এই শ্রেণি দেওয়া যায় না।'
      );
  }
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'এই খামারে পশুটি নেই।');
  if (animal.stage === input.stage) return ok({ changed: false });
  await prisma.animalStageEvent.create({
    data: {
      animalId,
      stage: input.stage,
      fromStage: animal.stage,
      setOn: toDate(dateKey),
      source: input.source ?? 'OWNER',
      note: input.note?.trim() || null,
      recordedByCustomerId: customerId,
    },
  });
  await recompute(animalId);
  return ok({ changed: true });
}

/** Set the same stage for many animals at once (e.g. a whole shed). At most 300 per call. */
export async function setStageMany(
  customerId: string,
  farmId: string,
  animalIds: string[],
  stage: string,
  now: Date = new Date()
) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'SET_STAGE')) return FORBIDDEN();
  if (!isStage(stage)) return fail(422, 'VALIDATION_ERROR', 'শ্রেণি সঠিক নয়');
  const ids = [...new Set(animalIds)].slice(0, 300);
  let applied = 0;
  for (const id of ids) {
    const res = await setAnimalStage(customerId, farmId, id, { stage, source: 'OWNER' }, now);
    if (res.ok && res.data.changed) applied += 1;
  }
  return ok({ applied, requested: ids.length });
}

/** Apply the system's suggestion to animals that have no stage yet. Animals without a suggestion are skipped. */
export async function confirmSuggestions(
  customerId: string,
  farmId: string,
  animalIds: string[],
  now: Date = new Date()
) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'SET_STAGE')) return FORBIDDEN();
  const list = await listFarmAnimals(customerId, farmId, now);
  if (!list.ok) return list;
  const wanted = new Set(animalIds);
  let applied = 0;
  for (const r of list.data.animals) {
    if (!wanted.has(r.id) || r.stage || !r.suggestedStage) continue;
    const res = await setAnimalStage(
      customerId,
      farmId,
      r.id,
      { stage: r.suggestedStage, source: 'SUGGESTION' },
      now
    );
    if (res.ok && res.data.changed) applied += 1;
  }
  return ok({ applied });
}

export async function stageHistory(customerId: string, farmId: string, animalId: string) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'VIEW_FARM')) return FORBIDDEN();
  const rows = await getPrisma().animalStageEvent.findMany({
    where: { animalId, deletedAt: null, animal: { farmId } },
    orderBy: [{ setOn: 'desc' }, { createdAt: 'desc' }],
    take: 100,
  });
  return ok({
    events: rows.map((r) => ({
      id: r.id,
      stage: r.stage,
      fromStage: r.fromStage,
      setOn: keyFromDbDate(r.setOn),
      source: r.source,
      note: r.note,
    })),
  });
}

export async function hideStageEvent(
  customerId: string,
  farmId: string,
  animalId: string,
  eventId: string
) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'SET_STAGE')) return FORBIDDEN();
  const r = await getPrisma().animalStageEvent.updateMany({
    where: { id: eventId, animalId, deletedAt: null, animal: { farmId } },
    data: { deletedAt: new Date() },
  });
  if (!r.count) return fail(404, 'EVENT_NOT_FOUND', 'এন্ট্রি পাওয়া যায়নি।');
  await recompute(animalId);
  return ok({ hidden: true });
}

/** Owner fixes a wrong bull / cow entry. A stage that no longer fits the new sex is cleared so the farmer picks again. */
export async function setAnimalSex(
  customerId: string,
  farmId: string,
  animalId: string,
  sex: 'MALE' | 'FEMALE'
) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, 'SET_STAGE')) return FORBIDDEN();
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({
    where: { id: animalId, farmId, deletedAt: null },
    select: { id: true, stage: true, dateOfBirth: true },
  });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'এই খামারে পশুটি নেই।');
  const stageFits =
    isStage(animal.stage) &&
    allowedStages(sex, ageMonths(animal.dateOfBirth, new Date())).includes(animal.stage);
  await prisma.animal.update({
    where: { id: animalId },
    data: { sex, ...(animal.stage && !stageFits ? { stage: null, stageSince: null } : {}) },
  });
  return ok({ sex, stageCleared: Boolean(animal.stage && !stageFits) });
}
