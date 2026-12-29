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
  ageTransition,
  isStage,
  suggestStage,
  suggestionReasonBn,
  nextStageFor,
  type Stage,
  type StageEvent,
} from './stage.rules.js';

const NOT_FOUND = () => fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
const FORBIDDEN = () => fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি আপনার নেই।');
const toDate = (key: string): Date => new Date(`${key}T00:00:00.000Z`);

function ageMonths(dob: Date | null, now: Date): number | null {
  if (!dob) return null;
  const m = (now.getUTCFullYear() - dob.getUTCFullYear()) * 12 +
    (now.getUTCMonth() - dob.getUTCMonth()) - (now.getUTCDate() < dob.getUTCDate() ? 1 : 0);
  return m < 0 ? null : m;
}

type AgeCandidate = { id: string; farmId: string | null; ownerId: string; sex: string; stage: string | null; dateOfBirth: Date | null };

async function persistAgeChanges(
  animals: AgeCandidate[], inFat: ReadonlySet<string>, lastMilk: ReadonlyMap<string, Date | null>, now: Date
): Promise<Map<string, Stage>> {
  const prisma = getPrisma();
  const today = todayKey(now);
  const changes = animals.flatMap((x) => {
    if (!x.farmId || (x.sex !== 'FEMALE' && x.sex !== 'MALE')) return [];
    const sex: 'FEMALE' | 'MALE' = x.sex;
    const stage = ageTransition(x.stage, sex, ageMonths(x.dateOfBirth, now), inFat.has(x.id));
    if (!stage) return [];
    const lm = lastMilk.get(x.id);
    const days = lm ? Math.floor((toDate(today).getTime() - toDate(keyFromDbDate(lm)).getTime()) / 86400_000) : null;
    return days === null || days > 14 ? [{ ...x, sex, stage } as const] : [];
  });
  const updated = new Map<string, Stage>();
  if (!changes.length) return updated;
  await prisma.$transaction(async (tx) => {
    for (const x of changes) {
      const changed = await tx.animal.updateMany({
        where: { id: x.id, farmId: x.farmId, stage: 'CALF', sex: x.sex, status: 'ACTIVE', deletedAt: null },
        data: { stage: x.stage, stageSince: toDate(today) },
      });
      if (!changed.count) continue;
      await tx.animalStageEvent.create({ data: {
        animalId: x.id, stage: x.stage, fromStage: 'CALF', setOn: toDate(today), source: 'AUTO_AGE',
        note: 'বয়স অনুযায়ী স্বয়ংক্রিয় শ্রেণি পরিবর্তন।', recordedByCustomerId: x.ownerId,
      } });
      updated.set(x.id, x.stage);
    }
  });
  return updated;
}

/** Reconcile active farm calves in bounded pages, even when nobody opens the farm screen. */
export async function reconcileFarmAges(now = new Date()): Promise<number> {
  const prisma = getPrisma();
  let cursor: string | undefined;
  let count = 0;
  for (;;) {
    const animals = await prisma.animal.findMany({
      where: { stage: 'CALF', sex: { in: ['FEMALE', 'MALE'] }, dateOfBirth: { not: null },
        status: 'ACTIVE', deletedAt: null, farm: { active: true } },
      select: { id: true, farmId: true, ownerId: true, sex: true, stage: true, dateOfBirth: true },
      orderBy: { id: 'asc' }, take: 500, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!animals.length) break;
    const ids = animals.map((a) => a.id);
    const [fat, milk] = await Promise.all([
      prisma.fatteningBatchAnimal.findMany({ where: { animalId: { in: ids }, removedAt: null }, select: { animalId: true } }),
      prisma.milkRecord.groupBy({ by: ['animalId'], where: { animalId: { in: ids } }, _max: { recordedDate: true } }),
    ]);
    count += (await persistAgeChanges(animals, new Set(fat.map((x) => x.animalId)),
      new Map(milk.map((x) => [x.animalId, x._max.recordedDate])), now)).size;
    cursor = animals[animals.length - 1]!.id;
    if (animals.length < 500) break;
  }
  return count;
}

export interface FarmAnimalRow {
  photoUrl: string | null;
  allowedStages: Stage[];
  id: string;
  name: string;
  tagNumber: string | null;
  sex: string;
  breedBn: string | null;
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
      farmId: true,
      ownerId: true,
      name: true,
      tagNumber: true,
      sex: true,
      dateOfBirth: true,
      shedId: true,
      stage: true,
      breed: { select: { labelBn: true } },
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
  const autoStages = await persistAgeChanges(animals, inFat, lastMilk, now);
  const rows: FarmAnimalRow[] = animals.map((x) => {
    const am = ageMonths(x.dateOfBirth, now);
    const stage = autoStages.get(x.id) ?? (isStage(x.stage) ? x.stage : null);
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
      breedBn: x.breed?.labelBn ?? null,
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
  now: Date = new Date(),
  expectedStage?: string | null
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
    where: { id: animalId, farmId, deletedAt: null, status: 'ACTIVE' },
    select: { id: true, stage: true, sex: true, dateOfBirth: true },
  });
  if (animal) {
    const sx = animal.sex === 'MALE' || animal.sex === 'FEMALE' ? animal.sex : 'UNKNOWN';
    if (sx === 'UNKNOWN') return fail(422, 'SEX_REQUIRED', 'আগে প্রাণীটি ষাঁড় না গাই তা ঠিক করুন।');
    if (!allowedStages(sx, ageMonths(animal.dateOfBirth, now)).includes(input.stage))
      return fail(
        422,
        'STAGE_NOT_ALLOWED',
        sx === 'MALE'
          ? 'ষাঁড়ের জন্য এই দল দেওয়া যায় না।'
          : 'এই প্রাণীর জন্য এই দল দেওয়া যায় না।'
      );
  }
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'এই বিভাগে প্রাণীটি নেই।');
  if (expectedStage !== undefined && animal.stage !== expectedStage)
    return fail(409, 'STAGE_CHANGED', 'শ্রেণি ইতিমধ্যে বদলেছে। আবার যাচাই করুন।');
  if (animal.stage === input.stage) return ok({ changed: false });
  const changed = await prisma.$transaction(async (tx) => {
    const locked = await tx.animal.updateMany({
      where: { id: animalId, farmId, stage: animal.stage, sex: animal.sex, status: 'ACTIVE', deletedAt: null },
      data: { stage: input.stage, stageSince: toDate(dateKey) },
    });
    if (!locked.count) return false;
    await tx.animalStageEvent.create({
      data: {
        animalId, stage: input.stage, fromStage: animal.stage, setOn: toDate(dateKey),
        source: input.source ?? 'OWNER', note: input.note?.trim() || null,
        recordedByCustomerId: customerId,
      },
    });
    const latest = await tx.animalStageEvent.findFirst({
      where: { animalId, deletedAt: null }, orderBy: [{ setOn: 'desc' }, { createdAt: 'desc' }],
    });
    if (latest) await tx.animal.update({ where: { id: animalId }, data: { stage: latest.stage, stageSince: latest.setOn } });
    return true;
  });
  if (!changed) return fail(409, 'STAGE_CHANGED', 'শ্রেণি ইতিমধ্যে বদলেছে। আবার যাচাই করুন।');
  return ok({ changed: true });
}

/** Apply a confirmed lifecycle event using the same permission and sex/age checks as a manual stage change. */
export async function applyStageEvent(
  customerId: string,
  farmId: string,
  animalId: string,
  input: { event: StageEvent; date?: string | undefined; note?: string | null | undefined },
  now: Date = new Date()
) {
  const access = await resolveAccess(customerId, farmId);
  if (!access) return NOT_FOUND();
  if (!can(access.role, 'SET_STAGE')) return FORBIDDEN();
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({
    where: { id: animalId, farmId, deletedAt: null, status: 'ACTIVE' },
    select: { stage: true },
  });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'এই বিভাগে প্রাণীটি নেই।');
  const previous = animal.stage === 'SICK_ISOLATED'
    ? await prisma.animalStageEvent.findFirst({
        where: { animalId, stage: 'SICK_ISOLATED', deletedAt: null },
        orderBy: [{ setOn: 'desc' }, { createdAt: 'desc' }],
        select: { fromStage: true },
      })
    : null;
  const next = nextStageFor(isStage(animal.stage) ? animal.stage : null, input.event,
    isStage(previous?.fromStage) ? previous.fromStage : null);
  if (!next) return fail(422, 'EVENT_NOT_ALLOWED', 'বর্তমান শ্রেণিতে এই ঘটনা প্রযোজ্য নয়।');
  return setAnimalStage(customerId, farmId, animalId, {
    stage: next, date: input.date, note: input.note ?? input.event, source: 'OWNER',
  }, now, animal.stage);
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
  // Why an animal could not be moved, per animal, so the app can name the ones left behind instead of only counting them.
  const refused: { animalId: string; code: string; message: string }[] = [];
  for (const id of ids) {
    const res = await setAnimalStage(customerId, farmId, id, { stage, source: 'OWNER' }, now);
    // `changed: false` only comes back when the animal is already in this stage — that is "in the group", not a refusal.
    if (res.ok) applied += 1;
    else refused.push({ animalId: id, code: res.code, message: res.message });
  }
  return ok({ applied, requested: ids.length, refused });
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
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'এই বিভাগে প্রাণীটি নেই।');
  const stageFits =
    isStage(animal.stage) &&
    allowedStages(sex, ageMonths(animal.dateOfBirth, new Date())).includes(animal.stage);
  await prisma.animal.update({
    where: { id: animalId },
    data: { sex, ...(animal.stage && !stageFits ? { stage: null, stageSince: null } : {}) },
  });
  return ok({ sex, stageCleared: Boolean(animal.stage && !stageFits) });
}
