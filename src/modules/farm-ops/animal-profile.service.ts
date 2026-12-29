import { getPrisma } from '../../shared/database/prisma.js';
import { createPrismaWeightStore, getWeightView } from '../animal-weight/index.js';
import { getAnimalCarePlan } from '../care-plan/care-plan.service.js';
import { getAnimalHistory } from '../care-plan/history.service.js';
import { fail, ok } from '../service-flow/result.js';
import { listIdentifiers } from './animal-identifiers.service.js';
import { can, type FarmRole } from './farm-ops.rules.js';
import { resolveAccess } from './farm-ops.service.js';
import { loadReproductiveStates } from './reproduction.service.js';
import { allowedStages } from './stage.rules.js';

/** Read one profile through the caller's own account or an explicitly shared section. */
export async function animalProfile(customerId: string, animalId: string, farmId?: string) {
  let role: FarmRole = 'OWNER';
  if (farmId) {
    const access = await resolveAccess(customerId, farmId);
    if (!access || !can(access.role, 'VIEW_FARM')) return fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
    role = access.role;
  }
  const db = getPrisma();
  const animal = await db.animal.findFirst({
    where: { id: animalId, deletedAt: null, ...(farmId ? { farmId } : { ownerId: customerId }) },
    select: {
      id: true, ownerId: true, farmId: true, shedId: true, name: true, sex: true, status: true,
      dateOfBirth: true, dobIsApproximate: true, tagNumber: true, color: true, notes: true, stage: true,
      species: { select: { code: true, labelBn: true, labelEn: true } },
      breed: { select: { code: true, labelBn: true, labelEn: true } }, breedNote: true,
      farm: { select: { name: true } }, shed: { select: { name: true } },
      photos: { orderBy: { createdAt: 'desc' }, take: 1, select: { url: true, mediaAssetId: true } },
      aiServiceRequests: { where: { status: 'COMPLETED' }, orderBy: { updatedAt: 'desc' }, take: 10, select: { id: true, aiServiceRecord: { select: { pregnancyCheckDate: true, serviceDate: true, breedOrSemenType: true, strawCount: true, semenBullId: true, semenBatchRef: { select: { batchNo: true } } } } } },
    },
  });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'প্রাণী পাওয়া যায়নি।');
  const showCosts = can(role, 'VIEW_COSTS');
  const [identifiers, weight, care, history, reproduction, reproEvents, stages, milk, treatments, health, ration, ledger, checkins, daily] = await Promise.all([
    listIdentifiers(animal.ownerId, animal.id),
    getWeightView(createPrismaWeightStore(), animal.ownerId, animal.id, 'GENERAL', new Date()),
    getAnimalCarePlan(animal.ownerId, animal.id),
    getAnimalHistory(animal.ownerId, animal.id),
    loadReproductiveStates(animal.ownerId, [animal.id]),
    db.livestockAuditLog.findMany({ where: { customerId: animal.ownerId, entityType: 'FARM_ANIMAL_REPRODUCTION', entityId: animalId },
      orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, payload: true } }),
    db.animalStageEvent.findMany({ where: { animalId, deletedAt: null }, orderBy: { setOn: 'desc' }, take: 100,
      select: { id: true, stage: true, setOn: true, source: true } }),
    db.milkRecord.findMany({ where: { animalId, customerId: animal.ownerId }, orderBy: { recordedDate: 'desc' }, take: 50,
      select: { id: true, recordedDate: true, session: true, quantityLiters: true } }),
    db.farmTreatment.findMany({ where: { animalId, customerId: animal.ownerId }, orderBy: { startDate: 'desc' }, take: 50,
      select: { id: true, title: true, status: true, startDate: true } }),
    db.healthEvent.findMany({ where: { animalId, customerId: animal.ownerId }, orderBy: { recordedDate: 'desc' }, take: 50,
      select: { id: true, title: true, eventType: true, recordedDate: true } }),
    db.feedRationPlan.findFirst({ where: { animalId, customerId: animal.ownerId, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' },
      select: { id: true, kind: true, selectedTier: true, costBdtPerDay: true } }),
    showCosts && animal.farmId ? db.farmLedgerEntry.findMany({
      where: { farmId: animal.farmId, animalId, deletedAt: null }, select: { direction: true, amountTk: true },
    }) : Promise.resolve(null),
    db.livestockAuditLog.findMany({ where: { customerId: animal.ownerId, entityType: 'ANIMAL_CHECKIN', entityId: animalId },
      orderBy: { createdAt: 'desc' }, take: 120, select: { id: true, payload: true, createdAt: true } }),
    animal.farmId ? db.farmDailyLog.findMany({ where: { farmId: animal.farmId, animalId, deletedAt: null },
      orderBy: { loggedOn: 'desc' }, take: 100, select: { id: true, kind: true, loggedOn: true, quantity: true,
        unit: true, session: true, title: true, note: true, asPerRation: true } }) : Promise.resolve([]),
  ]);
  const calfIds = reproEvents.map((e) => (e.payload as { calfId?: string } | null)?.calfId).filter((id): id is string => !!id);
  // `AiServiceRecord.semenBullId` carries no relation, so the bull behind a completed service is resolved in one
  // extra query rather than a join per record. Farmers see the genetics, never the technician or the company.
  const serviceFollowUps = animal.aiServiceRequests ?? [];
  const bullIds = [...new Set(serviceFollowUps.map((r) => r.aiServiceRecord?.semenBullId).filter((id): id is string => !!id))];
  const bulls = bullIds.length === 0 ? [] : await db.semenBull.findMany({
    where: { id: { in: bullIds } },
    select: { id: true, code: true, name: true, breedId: true, sireId: true, damId: true, grandsireId: true },
  });
  const bullById = new Map(bulls.map((b) => [b.id, b] as const));
  const parentLinks = await db.livestockAuditLog.findMany({ where: { customerId: animal.ownerId,
    entityType: 'FARM_ANIMAL_REPRODUCTION', payload: { path: ['calfId'], equals: animalId } }, select: { entityId: true } });
  const damIds = parentLinks.map((e) => e.entityId).filter((id): id is string => !!id);
  const familyIds = [...new Set([...calfIds, ...damIds])];
  const familyAnimals = familyIds.length ? await db.animal.findMany({ where: { id: { in: familyIds }, ownerId: animal.ownerId, deletedAt: null,
    ...(role === 'OWNER' || !farmId ? {} : { farmId }) }, select: { id: true, name: true, farmId: true } }) : [];
  const calves = familyAnimals.filter((a) => calfIds.includes(a.id));
  const dams = familyAnimals.filter((a) => damIds.includes(a.id));
  const photo = animal.photos[0];
  const { ownerId: _ownerId, photos: _photos, ...identity } = animal;
  const now = new Date();
  const dob = animal.dateOfBirth;
  const ageMonths = dob ? Math.max(0, (now.getUTCFullYear() - dob.getUTCFullYear()) * 12 +
    now.getUTCMonth() - dob.getUTCMonth() - (now.getUTCDate() < dob.getUTCDate() ? 1 : 0)) : null;
  const sex = animal.sex === 'MALE' || animal.sex === 'FEMALE' ? animal.sex : 'UNKNOWN';
  const events = history.ok ? history.data.events.map((e) => ({
    ...e, facts: !showCosts && e.kind === 'RATION' ? [] : e.facts,
  })) : [];
  return ok({
    role, allowedStages: allowedStages(sex, ageMonths), ageMonths,
    animal: { ...identity, photoUrl: photo?.url ?? (photo?.mediaAssetId ? `/api/mobile/uploads/${photo.mediaAssetId}` : null) },
    identifiers: identifiers.filter((i) => i.hiddenAt === null),
    weight: weight.ok ? { current: weight.data.current, gain: weight.data.gain, history: weight.data.history } : null,
    care: care.ok ? {
      todayKey: care.data.todayKey,
      setup: care.data.setup.map((s) => ({ engine: s.engine, status: s.status, titleBn: s.titleBn })),
      buckets: care.data.buckets.map((b) => ({ key: b.key, tasks: b.tasks.map((t) => ({
        kind: t.kind, titleBn: t.titleBn, dueKey: t.dueKey, state: t.state,
        ...(t.feedMeals ? { feedMeals: t.feedMeals } : {}),
      })) })),
      heldForUnwell: care.data.heldForUnwell, heldForNoReport: care.data.heldForNoReport,
    } : null,
    reproduction: reproduction.get(animalId) ?? { pregnant: null, lactating: null, conceptionDate: null },
    reproductionEvents: reproEvents.map((e) => {
      const p = e.payload as { event?: string; date?: string };
      return { id: e.id, event: p.event ?? null, date: p.date ?? null };
    }),
    aiServiceFollowUps: serviceFollowUps.map((request) => {
      const record = request.aiServiceRecord;
      const bull = record?.semenBullId ? bullById.get(record.semenBullId) : undefined;
      return {
        requestId: request.id,
        pregnancyCheckDate: record?.pregnancyCheckDate?.toISOString() ?? null,
        serviceDate: record?.serviceDate.toISOString() ?? null,
        breed: record?.breedOrSemenType ?? null,
        batchNo: record?.semenBatchRef?.batchNo ?? null,
        straws: record?.strawCount ?? null,
        bull: bull
          ? {
              code: bull.code,
              name: bull.name,
              breed: bull.breedId,
              sire: bull.sireId,
              dam: bull.damId,
              grandsire: bull.grandsireId,
            }
          : null,
      };
    }),
    stages, milk: milk.map((m) => ({ ...m, quantityLiters: Number(m.quantityLiters) })),
    treatments, health,
    ration: ration ? { id: ration.id, kind: ration.kind, tier: ration.selectedTier,
      costPerDayTk: showCosts ? Number(ration.costBdtPerDay) : null } : null,
    ledger: ledger === null || ledger.length === 0 ? null : {
      incomeTk: ledger.filter((r) => r.direction === 'INCOME').reduce((n, r) => n + Number(r.amountTk), 0),
      expenseTk: ledger.filter((r) => r.direction === 'EXPENSE').reduce((n, r) => n + Number(r.amountTk), 0),
    },
    history: events, checkinEvents: checkins, family: { calves, dams },
    daily: daily.map((d) => ({ ...d, quantity: d.quantity === null ? null : Number(d.quantity) })),
  });
}
