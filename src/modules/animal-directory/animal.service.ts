/**
 * One animal in the admin directory: everything known about it at a glance, and the changes an admin may make.
 * The changes run through the same registry functions as the owner's app, so farm, batch and history rules stay in one place.
 */
import { z } from 'zod';

import type { PrismaClient } from '../../generated/prisma/index.js';
import { AnimalRegistryError } from '../../legacy/web/lib/animal-registry/errors.js';
import { ageMonthsFromDob, splitCurrentAndHistory } from '../../legacy/web/lib/animal-registry/rules.js';
import { archiveAnimal, patchAnimal } from '../../legacy/web/lib/animal-registry/service.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, good, type Result } from '../customer-directory/directory.service.js';
import { iso, num } from '../customer-directory/record-kit.js';
import { reproductiveState, type ReproFact } from '../farm-ops/reproduction.rules.js';
import { maskName, maskPhone } from '../portal/masking.js';
import { recordAdminAudit, type AdminAuditInput } from '../portal/portal-audit.js';
import type { SupportActor } from '../support/support-admin.service.js';
import { checkReason } from '../support/support-policy.js';

import { photoUrl } from './animal-directory.service.js';
import { ANIMAL_SEXES } from './animal.rules.js';

export type AnimalDeps = {
  db: PrismaClient;
  audit: (i: AdminAuditInput) => Promise<void>;
  now: () => Date;
  patch: (ownerId: string, id: string, body: Parameters<typeof patchAnimal>[2]) => Promise<unknown>;
  archive: (ownerId: string, id: string, details: Parameters<typeof archiveAnimal>[2]) => Promise<unknown>;
};
export const animalDeps = (): AnimalDeps => ({ db: getPrisma(), audit: recordAdminAudit, now: () => new Date(), patch: patchAnimal, archive: archiveAnimal });

const NOT_FOUND = () => fail(404, 'NOT_FOUND', 'প্রাণীটি পাওয়া যায়নি।');
const label = { select: { code: true, labelBn: true, labelEn: true } } as const;
const REPRODUCTION = 'FARM_ANIMAL_REPRODUCTION';

export async function getAnimalDetail(actor: SupportActor, id: string, deps = animalDeps()): Result<unknown> {
  const { db } = deps;
  if (!id || id.length > 60) return NOT_FOUND();
  const a = await db.animal.findUnique({
    where: { id },
    include: {
      species: label, breed: label,
      farm: { select: { id: true, name: true, type: true, subType: true, active: true, villageName: true, locationLabel: true } },
      shed: { select: { name: true } },
      owner: { select: { id: true, displayName: true, user: { select: { id: true, phone: true } } } },
      photos: { select: { id: true, angle: true, mediaAssetId: true, url: true, createdAt: true, sortOrder: true }, orderBy: { createdAt: 'desc' }, take: 60 },
      measurements: { orderBy: { measuredAt: 'desc' }, take: 1 },
      analyses: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });
  if (!a) return NOT_FOUND();
  const subject = { subjectKind: 'ANIMAL', subjectId: id } as const;
  const day = deps.now().toISOString().slice(0, 10);
  const from = new Date(`${day}T00:00:00.000Z`);
  const month = new Date(from.getTime() - 30 * 86_400_000);
  const next = { where: { status: 'PLANNED', plannedOn: { gte: from } }, orderBy: { plannedOn: 'asc' }, take: 1 } as const;

  const [reproRows, setup, birth, ration, vaccinePlan, dewormPlan, lastWeight, milk30, lastMilk, checkin, lastMove, services, aiServices, consultations, treatments, vaccinations, dewormings, photoCount] = await Promise.all([
    db.livestockAuditLog.findMany({ where: { entityType: REPRODUCTION, entityId: id }, select: { payload: true } }),
    db.vaccinationSubjectSetup.findUnique({ where: { subjectKind_subjectId: subject }, select: { pregnancyState: true, conceptionOn: true, pregnancyAnsweredOn: true, lactationState: true } }),
    // The calving that names this animal as its calf; the owner's own rows only, so the search stays small.
    db.livestockAuditLog.findFirst({ where: { customerId: a.ownerId, entityType: REPRODUCTION, payload: { path: ['calfId'], equals: id } }, select: { entityId: true } }),
    db.feedRationPlan.findFirst({ where: { animalId: id, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, select: { id: true, selectedTier: true, costBdtPerDay: true, validUntil: true } }),
    db.vaccinationPlan.findFirst({ where: { ...subject, status: 'AUTHORIZED' }, orderBy: { versionNo: 'desc' }, select: { id: true, items: { ...next, select: { plannedOn: true, disease: { select: { nameBn: true, nameEn: true } } } } } }),
    db.dewormPlan.findFirst({ where: { ...subject, status: 'AUTHORIZED' }, orderBy: { versionNo: 'desc' }, select: { id: true, items: { ...next, select: { plannedOn: true, target: { select: { nameBn: true, nameEn: true } } } } } }),
    db.weightRecord.findFirst({ where: { animalId: id }, orderBy: { recordedAt: 'desc' }, select: { weightKg: true, recordedAt: true, method: true } }),
    db.milkRecord.aggregate({ where: { animalId: id, recordedDate: { gte: month } }, _sum: { quantityLiters: true } }),
    db.milkRecord.findFirst({ where: { animalId: id }, orderBy: { recordedDate: 'desc' }, select: { recordedDate: true } }),
    db.animalDailyCheckin.findFirst({ where: { animalId: id }, orderBy: { dayKey: 'desc' }, select: { status: true, dayKey: true, signs: true } }),
    db.livestockAuditLog.findFirst({ where: { entityType: 'ANIMAL_MOVEMENT', entityId: id }, orderBy: { createdAt: 'desc' }, select: { payload: true, createdAt: true } }),
    db.serviceRequest.count({ where: { animalId: id } }),
    db.aiServiceRequest.count({ where: { animalId: id } }),
    db.telemedConsultation.count({ where: { intakeAnimalId: id } }),
    db.farmTreatment.count({ where: { animalId: id, status: 'ACTIVE' } }),
    db.vaccinationEvent.count({ where: { ...subject, deletedAt: null } }),
    db.dewormEvent.count({ where: { ...subject, deletedAt: null } }),
    db.animalPhoto.count({ where: { animalId: id } }),
  ]);

  type StoredFact = ReproFact & { sequence?: number; calfId?: string };
  const facts = reproRows.map((r) => r.payload as StoredFact).sort((x, y) => (x.sequence ?? 0) - (y.sequence ?? 0));
  const repro = reproductiveState(facts);
  const relatives = [...new Set([...(birth?.entityId ? [birth.entityId] : []), ...facts.flatMap((f) => f.calfId ?? [])])];
  const family = relatives.length ? await db.animal.findMany({ where: { id: { in: relatives } }, select: { id: true, name: true, tagNumber: true, sex: true, dateOfBirth: true, status: true } }) : [];

  const masked = actor.role === 'SUPPORT';
  const m = a.measurements[0];
  const tape = m?.weightKg != null ? { kg: num(m.weightKg), at: m.measuredAt.toISOString(), source: m.source as string } : null;
  const batch = lastWeight ? { kg: num(lastWeight.weightKg), at: lastWeight.recordedAt.toISOString(), source: lastWeight.method as string } : null;
  const weight = tape && batch ? (tape.at >= batch.at ? tape : batch) : (tape ?? batch);
  const analysis = a.analyses[0];
  const leave = a.status === 'ACTIVE' ? null : (lastMove?.payload as { date?: string; buyer?: string; priceTk?: number; note?: string } | null);
  const vaccine = vaccinePlan?.items[0];
  const deworm = dewormPlan?.items[0];
  const isAdmin = !masked;
  const deleted = a.deletedAt !== null;
  const active = a.status === 'ACTIVE';

  return good({
    id: a.id,
    name: a.name,
    tag: a.tagNumber,
    kind: a.kind,
    species: a.species,
    breed: a.breed,
    breedNote: a.breedNote,
    sex: a.sex,
    bornAt: iso(a.dateOfBirth),
    bornApprox: a.dobIsApproximate,
    ageMonths: a.dateOfBirth ? ageMonthsFromDob(a.dateOfBirth) : null,
    color: a.color,
    notes: a.notes,
    status: a.status,
    deleted,
    stage: a.stage,
    stageSince: iso(a.stageSince),
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    photos: splitCurrentAndHistory(a.photos).current.flatMap((p) => {
      const url = photoUrl(p);
      return url ? [{ id: p.id, angle: p.angle, url, at: p.createdAt.toISOString() }] : [];
    }),
    masked,
    owner: { userId: a.owner.user.id, name: (masked ? maskName(a.owner.displayName) : a.owner.displayName) || null, phone: (masked ? maskPhone(a.owner.user.phone) : a.owner.user.phone) || null, customerId: a.owner.id },
    farm: a.farm ? { id: a.farm.id, name: a.farm.name, type: a.farm.subType ?? a.farm.type, active: a.farm.active, place: [a.farm.villageName, a.farm.locationLabel].filter(Boolean).join(', ') || null, shed: a.shed?.name ?? null } : null,
    weight: weight ? { ...weight, girthCm: weight === tape ? num(m?.heartGirthCm) : null, lengthCm: weight === tape ? num(m?.bodyLengthCm) : null } : null,
    photoAnalysis: analysis ? { status: analysis.status, weightKg: num(analysis.estimatedWeightKg), bodyCondition: masked ? null : analysis.bodyCondition, at: iso(analysis.completedAt ?? analysis.createdAt) } : null,
    reproduction:
      a.sex === 'FEMALE'
        ? {
            // Recorded events win; the vaccination questions fill in what no event says.
            pregnant: repro.pregnant ?? (setup?.pregnancyState === 'PREGNANT' ? true : setup?.pregnancyState === 'NOT_PREGNANT' ? false : null),
            conceivedOn: repro.pregnant ? repro.conceptionDate : repro.pregnant === null ? iso(setup?.conceptionOn) : null,
            lactating: repro.lactating ?? (setup?.lactationState === 'LACTATING' ? true : setup?.lactationState === 'NOT_LACTATING' ? false : null),
          }
        : null,
    family: family.map((f) => ({ id: f.id, relation: f.id === birth?.entityId ? 'MOTHER' : 'CALF', name: f.name ?? f.tagNumber, sex: f.sex, bornAt: iso(f.dateOfBirth), status: f.status })),
    care: {
      ration: ration ? { tier: ration.selectedTier, costPerDay: num(ration.costBdtPerDay), until: iso(ration.validUntil) } : null,
      vaccinePlanId: vaccinePlan?.id ?? null,
      nextVaccine: vaccine ? { bn: vaccine.disease.nameBn, en: vaccine.disease.nameEn, on: iso(vaccine.plannedOn) } : null,
      dewormPlanId: dewormPlan?.id ?? null,
      nextDeworm: deworm ? { bn: deworm.target.nameBn, en: deworm.target.nameEn, on: iso(deworm.plannedOn) } : null,
      checkin: checkin ? { status: checkin.status, day: checkin.dayKey, signs: masked ? [] : checkin.signs } : null,
      milk30Days: num(milk30._sum.quantityLiters),
      lastMilkOn: iso(lastMilk?.recordedDate),
    },
    left: leave ? { date: leave.date ?? iso(lastMove?.createdAt), buyer: isAdmin ? (leave.buyer ?? null) : null, priceTk: isAdmin && leave.priceTk ? String(leave.priceTk) : null, note: isAdmin ? (leave.note ?? null) : null } : null,
    counts: { photos: photoCount, services: services + aiServices + consultations, treatments: isAdmin ? treatments : 0, vaccinations, dewormings },
    can: { edit: isAdmin && !deleted, leave: isAdmin && !deleted && active, restore: isAdmin && !deleted && !active, seePrivate: isAdmin },
  });
}

// ---- changes ---------------------------------------------------------------------------------------------------------

const text = (max: number) => z.string().trim().max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => { const d = new Date(`${v}T00:00:00.000Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); });
/** An empty string clears a field; a field left out is not touched. */
const editSchema = z
  .object({
    name: text(120).optional(),
    tagNumber: text(120).optional(),
    breedCode: text(60).optional(),
    breedNote: text(200).optional(),
    sex: z.enum(ANIMAL_SEXES).optional(),
    dateOfBirth: day.optional(),
    color: text(80).optional(),
    notes: text(4000).optional(),
    reason: z.string(),
  })
  .strict();

const REGISTRY_MESSAGE: Partial<Record<AnimalRegistryError['code'], string>> = {
  TAG_ALREADY_USED: 'এই মালিকের অন্য প্রাণীতে এই ট্যাগ নম্বর আছে।',
  BREED_NOT_FOUND: 'এই প্রজাতিতে ওই জাত নেই।',
  ANIMAL_NOT_ACTIVE: 'প্রাণীটি এখন সক্রিয় নেই।',
  ANIMAL_NOT_FOUND: 'প্রাণীটি পাওয়া যায়নি।',
};
/** Registry errors are written for the app in English; the admin gets a sentence in Bengali. */
async function registry(work: Promise<unknown>): Promise<ReturnType<typeof fail> | null> {
  try {
    await work;
    return null;
  } catch (e) {
    if (e instanceof AnimalRegistryError) return fail(e.status, e.code, REGISTRY_MESSAGE[e.code] ?? 'কাজটি করা যায়নি।');
    throw e;
  }
}

const today = (now: Date): string => new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);

/** ADMIN only. Changing the sex or birth date can make the current stage impossible; the registry then clears it. */
export async function editAnimal(actor: SupportActor, id: string, input: unknown, deps = animalDeps()): Result<{ changed: string[]; stageCleared: boolean }> {
  if (actor.role === 'SUPPORT') return fail(403, 'FORBIDDEN', 'তথ্য সম্পাদনা শুধু অ্যাডমিন করতে পারে।');
  const p = editSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', `${p.error.issues[0]?.path.join('.') ?? ''}: তথ্যটি ঠিক নয়।`);
  const { reason, ...wanted } = p.data;
  const r = checkReason(reason);
  if (!r.ok) return fail(422, r.code, r.message);
  if (wanted.dateOfBirth && wanted.dateOfBirth > today(deps.now())) return fail(422, 'INVALID_INPUT', 'জন্মতারিখ ভবিষ্যতের হতে পারে না।');

  const select = { ownerId: true, deletedAt: true, name: true, tagNumber: true, breedNote: true, sex: true, dateOfBirth: true, dobIsApproximate: true, color: true, notes: true, stage: true, breed: { select: { code: true } } } as const;
  const before = await deps.db.animal.findUnique({ where: { id }, select });
  if (!before || before.deletedAt) return NOT_FOUND();
  const flat = (x: typeof before) => ({ name: x.name ?? '', tagNumber: x.tagNumber ?? '', breedCode: x.breed?.code ?? '', breedNote: x.breedNote ?? '', sex: x.sex as string, dateOfBirth: x.dateOfBirth?.toISOString().slice(0, 10) ?? '', color: x.color ?? '', notes: x.notes ?? '' });
  const old = flat(before);
  const body = Object.fromEntries(Object.entries(wanted).filter(([k, v]) => v !== undefined && (v !== old[k as keyof typeof old] || (k === 'dateOfBirth' && before.dobIsApproximate))));
  const changed = Object.keys(body) as (keyof typeof old)[];
  if (changed.length === 0) return fail(409, 'NO_CHANGE', 'কোনো তথ্য বদলানো হয়নি।');

  const refused = await registry(deps.patch(before.ownerId, id, body));
  if (refused) return refused;
  const after = await deps.db.animal.findUniqueOrThrow({ where: { id }, select });
  const now = flat(after);
  // Notes can hold anything a farmer wrote, so the log only says that they changed.
  const logged = (x: typeof old) => Object.fromEntries(changed.map((k) => [k, k === 'notes' ? '…' : x[k]]));
  await deps.audit({ actorUserId: actor.id, actorRole: actor.role, action: 'ANIMAL_EDITED', targetType: 'Animal', targetId: id, reason: r.value, before: logged(old), after: logged(now) });
  return good({ changed, stageCleared: before.stage !== null && after.stage === null });
}

const statusSchema = z.object({ action: z.enum(['SOLD', 'DECEASED', 'TRANSFERRED', 'RESTORE']), date: day.optional(), reason: z.string() }).strict();

/**
 * ADMIN only. Takes an animal out of the herd (sold, died, given away) or undoes that.
 * A price is never asked for here: the sale would become income in the farmer's own books.
 */
export async function setAnimalStatus(actor: SupportActor, id: string, input: unknown, deps = animalDeps()): Result<{ status: string }> {
  if (actor.role === 'SUPPORT') return fail(403, 'FORBIDDEN', 'অবস্থা বদলানো শুধু অ্যাডমিন করতে পারে।');
  const p = statusSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'তথ্যটি ঠিক নয়।');
  const { action } = p.data;
  const r = checkReason(p.data.reason);
  if (!r.ok) return fail(422, r.code, r.message);
  const now = deps.now();
  const date = p.data.date ?? today(now);
  const a = await deps.db.animal.findUnique({ where: { id }, select: { ownerId: true, status: true, farmId: true, deletedAt: true } });
  if (!a || a.deletedAt) return NOT_FOUND();

  if (action === 'RESTORE') {
    if (a.status === 'ACTIVE') return fail(409, 'ALREADY_ACTIVE', 'প্রাণীটি আগে থেকেই সক্রিয়।');
    const done = await deps.db.$transaction(async (tx) => {
      const hit = await tx.animal.updateMany({ where: { id, status: a.status, deletedAt: null }, data: { status: 'ACTIVE' } });
      if (!hit.count) return false;
      // The sale did not happen, so its income goes too. Freeing the source key lets a later, real sale be recorded.
      await tx.farmLedgerEntry.updateMany({ where: { sourceKey: `animal-sale:${id}`, deletedAt: null }, data: { deletedAt: now, sourceKey: null } });
      await tx.livestockAuditLog.create({ data: { customerId: a.ownerId, action: 'LIVESTOCK_UPDATED', entityType: 'ANIMAL_MOVEMENT', entityId: id, actorUserId: actor.id, payload: { event: 'RESTORED', fromFarmId: a.farmId, toFarmId: a.farmId } } });
      return true;
    });
    if (!done) return fail(409, 'CHANGED', 'এর মধ্যে প্রাণীর অবস্থা বদলেছে। পেজটি আবার লোড করুন।');
  } else {
    if (a.status !== 'ACTIVE') return fail(409, 'ANIMAL_NOT_ACTIVE', 'প্রাণীটি এখন সক্রিয় নেই।');
    if (date > today(now)) return fail(422, 'INVALID_INPUT', 'তারিখ ভবিষ্যতের হতে পারে না।');
    // The farmer sees this note in the animal's history; the admin's own reason stays in the admin log.
    const refused = await registry(deps.archive(a.ownerId, id, { reason: action, date, note: 'প্রাণী ডাক্তার অ্যাডমিন থেকে' }));
    if (refused) return refused;
  }
  const status = action === 'RESTORE' ? 'ACTIVE' : action === 'TRANSFERRED' ? 'ARCHIVED' : action;
  await deps.audit({ actorUserId: actor.id, actorRole: actor.role, action: action === 'RESTORE' ? 'ANIMAL_RESTORED' : 'ANIMAL_CLOSED', targetType: 'Animal', targetId: id, reason: r.value, before: { status: a.status }, after: { status, ...(action === 'RESTORE' ? {} : { event: action, date }) } });
  return good({ status });
}
