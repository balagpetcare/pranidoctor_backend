/**
 * Everything recorded about one animal, as named datasets of flat rows and one merged timeline.
 * `private` datasets (clinical text, prescriptions, the farm's own books, the admin log) are for ADMIN and SUPER_ADMIN only.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/index.js';
import { fail, type Result } from '../customer-directory/directory.service.js';
import { clip, iso, listStaffActions, newest, num, older, poisha, readDataset, readTimeline, type Item, type RecordDataset, type RecordPage, type Seek, type TimelinePage } from '../customer-directory/record-kit.js';
import type { SupportActor } from '../support/support-admin.service.js';

import { photoUrl } from './animal-directory.service.js';

type Dataset = RecordDataset<string>;
const subject = (subjectId: string) => ({ subjectKind: 'ANIMAL', subjectId, deletedAt: null }) as const;
const doctor = { select: { displayName: true } } as const;

/** Farm ids inside history entries are shown as names. */
async function farmNames(db: PrismaClient, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  return new Map(wanted.length ? (await db.farm.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } })).map((f) => [f.id, f.name]) : []);
}
const history = (db: PrismaClient, entityType: string, entityId: string, s: Seek) =>
  db.livestockAuditLog.findMany({ where: { entityType, entityId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take, select: { id: true, createdAt: true, payload: true } });
const staff = (db: PrismaClient, id: string, s: Seek): Promise<Item[]> => listStaffActions(db, { targetType: 'Animal', targetId: id }, s);

/** Pages by a time column. Child rows are selected and counted here: Prisma's `_count` groups the whole child table first. */
const on = <F extends string>(field: F, s: Seek) => ({ where: older(field, s.cur), orderBy: newest(field), take: s.take });

export const ANIMAL_DATASETS = {
  // ---- identity ----
  photos: {
    load: async (db, animalId, s) =>
      (await db.animalPhoto.findMany({ where: { animalId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { angle: x.angle, url: photoUrl(x) } })),
  },
  identifiers: {
    load: async (db, animalId, s) =>
      (await db.animalIdentifier.findMany({ where: { animalId, ...older('createdAt', s.cur) }, orderBy: newest('createdAt'), take: s.take }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { kind: x.kind, value: x.value, status: x.hiddenAt ? 'HIDDEN' : 'ACTIVE' } })),
  },
  movements: {
    load: async (db, animalId, s) => {
      const rows = await history(db, 'ANIMAL_MOVEMENT', animalId, s);
      type Move = { event?: string; reason?: string; fromFarmId?: string | null; toFarmId?: string | null; date?: string };
      const farms = await farmNames(db, rows.flatMap((x) => { const m = x.payload as Move | null; return [m?.fromFarmId, m?.toFarmId]; }));
      return rows.map((x) => {
        const m = (x.payload ?? {}) as Move;
        return { at: x.createdAt, id: x.id, row: { event: m.reason ?? m.event ?? null, from: farms.get(m.fromFarmId ?? '') ?? null, to: m.toFarmId === m.fromFarmId ? null : (farms.get(m.toFarmId ?? '') ?? null), day: m.date ?? null } };
      });
    },
  },
  stages: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.animalStageEvent.findMany({ ...q, where: { animalId, deletedAt: null, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { stage: x.stage, from: x.fromStage, day: iso(x.setOn), source: x.source, note: clip(x.note) } }));
    },
  },

  // ---- growth and production ----
  weights: {
    load: async (db, animalId, s) => {
      const q = on('measuredAt', s);
      return (await db.animalMeasurement.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.measuredAt, id: x.id, row: { kg: num(x.weightKg), girth: num(x.heartGirthCm), length: num(x.bodyLengthCm), source: x.source, note: clip(x.note) } }));
    },
  },
  batchWeights: {
    load: async (db, animalId, s) => {
      const q = on('recordedAt', s);
      return (await db.weightRecord.findMany({ ...q, where: { animalId, ...q.where }, include: { batch: { select: { name: true } } } }))
        .map((x) => ({ at: x.recordedAt, id: x.id, row: { batch: x.batch.name, kg: num(x.weightKg), method: x.method, note: clip(x.note) } }));
    },
  },
  photoAnalyses: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.animalAnalysis.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { kg: num(x.estimatedWeightKg), confidence: x.confidence == null ? null : Math.round(Number(x.confidence) * 100), color: x.detectedColor, error: x.errorCode, status: x.status } }));
    },
  },
  batches: {
    load: async (db, animalId, s) => {
      const q = on('joinedAt', s);
      return (await db.fatteningBatchAnimal.findMany({ ...q, where: { animalId, ...q.where }, include: { batch: { select: { name: true, goalType: true, status: true } } } }))
        .map((x) => ({ at: x.joinedAt, id: x.id, row: { name: x.batch.name, goal: x.batch.goalType, leftAt: iso(x.removedAt), status: x.batch.status } }));
    },
  },
  milk: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.milkRecord.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { day: iso(x.recordedDate), session: x.session, litres: num(x.quantityLiters), note: clip(x.notes) } }));
    },
  },
  rations: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.feedRationPlan.findMany({ ...q, where: { animalId, ...q.where }, select: { id: true, createdAt: true, status: true, versionNo: true, selectedTier: true, costBdtPerDay: true, validFrom: true, validUntil: true, source: true } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { version: x.versionNo, tier: x.selectedTier, amount: num(x.costBdtPerDay), from: iso(x.validFrom), until: iso(x.validUntil), source: x.source, status: x.status } }));
    },
  },
  rationEvents: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.feedOversightEvent.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { action: x.action, by: x.actorKind, person: x.actorLabel, reason: x.reasonCode, note: clip(x.noteBn) } }));
    },
  },
  feeds: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.feedRecord.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { day: iso(x.recordedDate), type: x.feedType, quantity: num(x.amount), unit: x.unit, amount: num(x.costBdt) } }));
    },
  },
  feedUse: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.feedConsumption.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { day: iso(x.recordedDate), quantity: num(x.amount), unit: x.unit, amount: num(x.costBdt), note: clip(x.notes) } }));
    },
  },

  // ---- breeding ----
  reproduction: {
    load: async (db, animalId, s) =>
      (await history(db, 'FARM_ANIMAL_REPRODUCTION', animalId, s)).map((x) => {
        const e = (x.payload ?? {}) as { event?: string; date?: string; conceptionDate?: string; note?: string };
        return { at: x.createdAt, id: x.id, row: { event: e.event ?? null, day: e.date ?? null, conceivedOn: e.conceptionDate ?? null, note: clip(e.note) } };
      }),
  },
  inseminations: {
    load: async (db, animalId, s) => {
      const q = on('serviceDate', s);
      return (await db.aiServiceRecord.findMany({ ...q, where: { animalId, ...q.where }, include: { technicianProfile: doctor } }))
        .map((x) => ({ at: x.serviceDate, id: x.id, row: { semen: x.breedOrSemenType, batch: x.semenBatch, straws: x.strawCount, provider: x.technicianProfile.displayName, checkOn: iso(x.pregnancyCheckDate), amount: num(x.totalFee), payment: x.paymentStatus } }));
    },
  },
  heatReminders: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.heatReminder.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { kind: x.kind, dueAt: iso(x.scheduledFor), sentAt: iso(x.sentAt), status: x.status } }));
    },
  },

  // ---- health ----
  vaccinations: {
    load: async (db, animalId, s) => {
      const q = on('administeredOn', s);
      return (await db.vaccinationEvent.findMany({ ...q, where: { ...subject(animalId), ...q.where }, include: { disease: { select: { nameBn: true, nameEn: true } } } }))
        .map((x) => ({ at: x.administeredOn, id: x.id, row: { name: x.disease.nameBn, nameEn: x.disease.nameEn, dose: x.doseNo, batch: x.batchNo, source: x.source, status: x.verification } }));
    },
  },
  vaccinePlans: {
    load: async (db, subjectId, s) => {
      const q = on('createdAt', s);
      return (await db.vaccinationPlan.findMany({ ...q, where: { subjectKind: 'ANIMAL', subjectId, ...q.where }, select: { id: true, createdAt: true, versionNo: true, status: true, authorizedAt: true, vetNoteBn: true, items: { select: { id: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { version: x.versionNo, items: x.items.length, authorizedAt: iso(x.authorizedAt), note: clip(x.vetNoteBn), status: x.status } }));
    },
  },
  dewormings: {
    load: async (db, animalId, s) => {
      const q = on('administeredOn', s);
      return (await db.dewormEvent.findMany({ ...q, where: { ...subject(animalId), ...q.where }, include: { target: { select: { nameBn: true, nameEn: true } }, product: { select: { brandNameBn: true } } } }))
        .map((x) => ({ at: x.administeredOn, id: x.id, row: { name: x.target.nameBn, nameEn: x.target.nameEn, product: x.product?.brandNameBn ?? x.ownerTypedName, dose: x.doseText, source: x.source, status: x.verification } }));
    },
  },
  dewormPlans: {
    load: async (db, subjectId, s) => {
      const q = on('createdAt', s);
      return (await db.dewormPlan.findMany({ ...q, where: { subjectKind: 'ANIMAL', subjectId, ...q.where }, select: { id: true, createdAt: true, versionNo: true, status: true, authorizedAt: true, vetNoteBn: true, items: { select: { id: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { version: x.versionNo, items: x.items.length, authorizedAt: iso(x.authorizedAt), note: clip(x.vetNoteBn), status: x.status } }));
    },
  },
  /** Written before the vaccination and deworming plans existed. */
  oldVaccines: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.vaccineRecord.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { name: x.vaccineName, dueAt: iso(x.scheduledDate), givenAt: iso(x.administeredDate), nextAt: iso(x.nextDueDate), status: x.status } }));
    },
  },
  oldDewormings: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.dewormingRecord.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { product: x.productName, givenAt: iso(x.administeredDate), nextAt: iso(x.nextDueDate) } }));
    },
  },
  checkins: {
    private: true,
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.animalDailyCheckin.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { day: x.dayKey, condition: x.status, signs: x.signs.join(','), note: clip(x.note) } }));
    },
  },
  health: {
    private: true,
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.healthEvent.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { day: iso(x.recordedDate), type: x.eventType, title: clip(x.title), disease: clip(x.diseaseName ?? x.diagnosis), note: clip(x.notes) } }));
    },
  },
  treatments: {
    private: true,
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.farmTreatment.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { title: clip(x.title), diagnosis: clip(x.diagnosis), startAt: iso(x.startDate), endAt: iso(x.endDate), status: x.status } }));
    },
  },
  cases: {
    private: true,
    load: async (db, animalId, s) => {
      const q = on('recordedAt', s);
      return (await db.treatmentCase.findMany({ ...q, where: { animalId, ...q.where }, include: { doctor, aiTechnician: doctor } }))
        .map((x) => ({ at: x.recordedAt, id: x.id, row: { provider: x.doctor?.displayName ?? x.aiTechnician?.displayName ?? null, complaint: clip(x.chiefComplaint), diagnosis: clip(x.diagnosis), followUpAt: iso(x.followUpDate), status: x.status, request: x.serviceRequestId } }));
    },
  },
  prescriptions: {
    private: true,
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.prescription.findMany({ ...q, where: { animalId, ...q.where }, include: { doctor, aiTechnician: doctor, items: { select: { id: true } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { provider: x.doctor?.displayName ?? x.aiTechnician?.displayName ?? null, medicines: x.items.length, until: iso(x.validUntil), status: x.status } }));
    },
  },

  // ---- services ----
  serviceRequests: {
    load: async (db, animalId, s) => {
      const q = on('submittedAt', s);
      return (await db.serviceRequest.findMany({ ...q, where: { animalId, ...q.where }, select: { id: true, submittedAt: true, offeringTitle: true, serviceType: true, status: true, isEmergency: true, totalFeeBdt: true, serviceCategory: { select: { name: true } }, assignedDoctor: doctor, assignedTechnician: doctor } }))
        .map((x) => ({ at: x.submittedAt, id: x.id, row: { title: x.offeringTitle ?? x.serviceCategory.name, type: x.serviceType, provider: x.assignedDoctor?.displayName ?? x.assignedTechnician?.displayName ?? null, emergency: x.isEmergency, amount: num(x.totalFeeBdt), status: x.status } }));
    },
  },
  aiRequests: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.aiServiceRequest.findMany({ ...q, where: { animalId, ...q.where }, include: { technicianProfile: doctor } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { breed: x.breed, provider: x.technicianProfile?.displayName ?? null, emergency: x.isEmergency, amount: num(x.finalFee ?? x.estimatedFee), payment: x.paymentStatus, status: x.status } }));
    },
  },
  consultations: {
    load: async (db, intakeAnimalId, s) => {
      const q = on('createdAt', s);
      return (await db.telemedConsultation.findMany({ ...q, where: { intakeAnimalId, ...q.where }, include: { doctor: { select: { doctorProfile: doctor } } } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { mode: x.mode, provider: x.doctor.doctorProfile?.displayName ?? null, amount: poisha(x.feePoisha), scheduledAt: iso(x.scheduledStart), status: x.status } }));
    },
  },

  // ---- farm books and work ----
  expenses: {
    private: true,
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.livestockExpense.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { day: iso(x.recordedDate), category: x.category, amount: num(x.amountBdt), note: clip(x.notes) } }));
    },
  },
  ledger: {
    private: true,
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.farmLedgerEntry.findMany({ ...q, where: { animalId, deletedAt: null, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { day: iso(x.occurredOn), direction: x.direction, category: x.category, amount: num(x.amountTk), note: clip(x.note) } }));
    },
  },
  tasks: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.farmTask.findMany({ ...q, where: { animalId, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { title: clip(x.title), dueAt: iso(x.dueOn), doneAt: iso(x.doneAt), status: x.status } }));
    },
  },
  dailyLogs: {
    load: async (db, animalId, s) => {
      const q = on('createdAt', s);
      return (await db.farmDailyLog.findMany({ ...q, where: { animalId, deletedAt: null, ...q.where } }))
        .map((x) => ({ at: x.createdAt, id: x.id, row: { day: iso(x.loggedOn), kind: x.kind, title: clip(x.title), quantity: num(x.quantity), unit: x.unit, note: clip(x.note) } }));
    },
  },

  adminLog: { private: true, load: staff },
} satisfies Record<string, Dataset>;

export type AnimalDatasetKey = keyof typeof ANIMAL_DATASETS;
const isDataset = (v: string): v is AnimalDatasetKey => Object.hasOwn(ANIMAL_DATASETS, v);

/** The sources of the timeline, by filter group. Rows about money stay with their event (a service, a ration). */
export const ANIMAL_ACTIVITY = {
  herd: ['movements', 'stages', 'identifiers', 'batches', 'photos'],
  production: ['weights', 'batchWeights', 'milk', 'rations', 'rationEvents'],
  breeding: ['reproduction', 'inseminations'],
  health: ['vaccinations', 'dewormings', 'checkins', 'health', 'treatments', 'cases', 'prescriptions'],
  service: ['serviceRequests', 'aiRequests', 'consultations'],
  admin: ['adminLog'],
} as const satisfies Record<string, readonly AnimalDatasetKey[]>;
export type AnimalActivityGroup = keyof typeof ANIMAL_ACTIVITY;

const exists = async (db: PrismaClient, id: string): Promise<boolean> =>
  id.length > 0 && id.length <= 60 && (await db.animal.findUnique({ where: { id }, select: { id: true } } satisfies Prisma.AnimalFindUniqueArgs)) !== null;

export async function listAnimalRecords(actor: SupportActor, id: string, dataset: string, input: unknown, db: PrismaClient = getPrisma()): Result<RecordPage> {
  if (!isDataset(dataset)) return fail(404, 'NOT_FOUND', 'এই তালিকা নেই।');
  const def: Dataset = ANIMAL_DATASETS[dataset];
  if (def.private && actor.role === 'SUPPORT') return fail(403, 'FORBIDDEN', 'এই তথ্য শুধু অ্যাডমিন দেখতে পারে।');
  if (!(await exists(db, id))) return fail(404, 'NOT_FOUND', 'প্রাণীটি পাওয়া যায়নি।');
  return readDataset(def, db, id, input, []);
}

export async function listAnimalActivity(actor: SupportActor, id: string, input: Record<string, string>, db: PrismaClient = getPrisma()): Result<TimelinePage> {
  const { group, ...rest } = input;
  if (group && !Object.hasOwn(ANIMAL_ACTIVITY, group)) return fail(422, 'INVALID_INPUT', 'Invalid query');
  if (!(await exists(db, id))) return fail(404, 'NOT_FOUND', 'প্রাণীটি পাওয়া যায়নি।');
  const wanted: AnimalDatasetKey[] = (group ? [group as AnimalActivityGroup] : (Object.keys(ANIMAL_ACTIVITY) as AnimalActivityGroup[])).flatMap((g) => [...ANIMAL_ACTIVITY[g]]);
  const sources = Object.fromEntries(wanted.map((k): [string, Dataset] => [k, ANIMAL_DATASETS[k]]).filter(([, d]) => actor.role !== 'SUPPORT' || !d.private));
  return readTimeline(sources, db, id, rest, []);
}
