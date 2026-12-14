/**
 * Subject loading, per-subject setup (group + history declaration) and vaccination history events.
 * All reads/writes are scoped by customerId. Owner-entered records are UNVERIFIED; a vet's own
 * records are VERIFIED; a vet can verify or reject others' records.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import type { EngineEvent, HistoryDeclaration } from './engine.js';
import { keyFromDbDate, todayKey, type DateKey } from './flock-age.rules.js';
import { conceptionFromMonth } from '../deworming/pregnancy.window.js';
import { freshPregnancy } from './pregnancy.rules.js';
import { asksReproductiveQuestions, fromAnimal, fromFlock, type SubjectKind, type VaccinationSubject } from './subject.adapter.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);
const isDateKey = (s: unknown): s is DateKey => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export type ActorRole = 'OWNER' | 'TECHNICIAN' | 'VET';
export interface Actor {
  userId: string;
  role: ActorRole;
}

export interface LoadedSubject {
  subject: VaccinationSubject;
  label: string;
  /** Flocks only: current head-count (covered-count ceiling). */
  flockQuantity: number | null;
}

// ── subject ──────────────────────────────────────────────────────────────────

export async function loadSubject(customerId: string, kind: SubjectKind, id: string, now: Date = new Date()): Promise<FlowResult<LoadedSubject>> {
  const prisma = getPrisma();
  let loaded: LoadedSubject | null = null;

  if (kind === 'ANIMAL') {
    const a = await prisma.animal.findFirst({
      where: { id, ownerId: customerId, deletedAt: null },
      include: { species: { select: { code: true } }, farm: { select: { subType: true } } },
    });
    if (a) {
      loaded = {
        label: a.name ?? 'প্রাণী',
        flockQuantity: null,
        subject: fromAnimal({ id: a.id, customerId: a.ownerId, speciesCode: a.species.code, farmSubType: a.farm?.subType ?? null, sex: a.sex, dateOfBirth: a.dateOfBirth, createdAt: a.createdAt }, now),
      };
    }
  } else {
    const f = await prisma.flock.findFirst({ where: { id, customerId, deletedAt: null }, include: { group: true } });
    if (f) {
      loaded = {
        label: f.name,
        flockQuantity: f.quantity,
        subject: fromFlock({ id: f.id, customerId: f.customerId, groupCode: f.group.code, speciesCode: f.group.speciesCode, placementDate: f.placementDate, ageAtPlacementDays: f.ageAtPlacementDays }, now),
      };
    }
  }
  if (!loaded) return fail(404, 'SUBJECT_NOT_FOUND', 'প্রাণী বা ফ্লক পাওয়া যায়নি।');

  // Owner-declared lactation and pregnancy (females only). Unanswered or stale stays UNKNOWN, never "no".
  if (asksReproductiveQuestions(loaded.subject)) {
    const row = await prisma.vaccinationSubjectSetup.findUnique({ where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } }, select: { lactationState: true, pregnancyState: true, pregnancyAnsweredOn: true, conceptionOn: true } });
    if (row?.lactationState) loaded.subject = { ...loaded.subject, lactationState: row.lactationState };
    const preg = freshPregnancy(row, now);
    if (preg) loaded.subject = { ...loaded.subject, reproductiveState: preg, conceptionKey: preg === 'PREGNANT' && row?.conceptionOn ? keyFromDbDate(row.conceptionOn) : null };
  } else if (loaded.subject.unit === 'ANIMAL') {
    // Males and animals too young to breed cannot be pregnant or lactating: not applicable (so the product gate does not treat them as a risk).
    loaded.subject = { ...loaded.subject, lactationState: 'NOT_APPLICABLE', reproductiveState: 'NOT_APPLICABLE' };
  }

  // An explicit owner/vet group choice resolves an ambiguous subject — never the other way round.
  const s = loaded.subject;
  if (s.groupResolution === 'NEEDS_SELECTION') {
    const setup = await prisma.vaccinationSubjectSetup.findUnique({ where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } }, include: { group: true } });
    const g = setup?.group;
    if (g && g.status === 'PUBLISHED' && groupFitsSubject(g.speciesCode, s.speciesCode)) {
      loaded.subject = { ...s, groupCode: g.code, groupResolution: 'RESOLVED', speciesCode: s.speciesCode ?? g.speciesCode };
    }
  }
  return ok(loaded);
}

/** Group must match the subject's species; poultry profiles (species unknown) accept chicken/duck groups. */
function groupFitsSubject(groupSpecies: string, subjectSpecies: string | null): boolean {
  if (subjectSpecies) return subjectSpecies === groupSpecies;
  return groupSpecies === 'CHICKEN' || groupSpecies === 'DUCK';
}

// ── setup ────────────────────────────────────────────────────────────────────

export interface SetupView {
  subjectKind: SubjectKind;
  subjectId: string;
  groupCode: string | null;
  historyDeclaration: HistoryDeclaration;
  /** null = not answered. Only asked for female individual animals. */
  lactationState: 'LACTATING' | 'NOT_LACTATING' | null;
  needsLactationAnswer: boolean;
  /** Current (fresh) pregnancy answer; null = not answered or too old. */
  pregnancyState: 'PREGNANT' | 'NOT_PREGNANT' | null;
  needsPregnancyAnswer: boolean;
}

export async function getSetup(customerId: string, kind: SubjectKind, id: string): Promise<FlowResult<SetupView>> {
  const s = await loadSubject(customerId, kind, id);
  if (!s.ok) return s;
  const row = await getPrisma().vaccinationSubjectSetup.findUnique({ where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } } });
  const subj = s.data.subject;
  const asks = asksReproductiveQuestions(subj);
  const preg = freshPregnancy(row, new Date());
  return ok({ subjectKind: kind, subjectId: id, groupCode: subj.groupCode, historyDeclaration: row?.historyDeclaration ?? null, lactationState: row?.lactationState ?? null, needsLactationAnswer: asks && !row?.lactationState, pregnancyState: preg, needsPregnancyAnswer: asks && !preg });
}

export interface SetupInput {
  groupCode?: string | null;
  historyDeclaration?: 'NONE_GIVEN' | 'SOME_GIVEN' | 'UNKNOWN';
  lactationState?: 'LACTATING' | 'NOT_LACTATING';
  pregnancyState?: 'PREGNANT' | 'NOT_PREGNANT';
  /** Which month of pregnancy (1–10); only with PREGNANT. Gives the estimated conception day. */
  pregnancyMonth?: number;
}

export async function updateSetup(customerId: string, kind: SubjectKind, id: string, input: SetupInput, actorUserId: string): Promise<FlowResult<SetupView>> {
  const loaded = await loadSubject(customerId, kind, id);
  if (!loaded.ok) return loaded;
  const subject = loaded.data.subject;
  const prisma = getPrisma();

  let groupId: string | undefined;
  if (input.groupCode !== undefined && input.groupCode !== null) {
    if (kind === 'FLOCK') return fail(409, 'FLOCK_GROUP_FIXED', 'ফ্লকের গ্রুপ ফ্লক সম্পাদনা থেকে বদলান।');
    const g = await prisma.vaccinationGroup.findFirst({ where: { code: input.groupCode, status: 'PUBLISHED' } });
    if (!g) return fail(404, 'GROUP_NOT_AVAILABLE', 'এই গ্রুপ এখনো চালু নয়।');
    if (!groupFitsSubject(g.speciesCode, subject.speciesCode)) return fail(409, 'GROUP_SPECIES_MISMATCH', 'গ্রুপটি এই প্রজাতির জন্য নয়।');
    groupId = g.id;
  }
  if (input.lactationState !== undefined) {
    if (!['LACTATING', 'NOT_LACTATING'].includes(input.lactationState)) return fail(400, 'LACTATION_INVALID', 'দুগ্ধবতী অবস্থার উত্তর সঠিক নয়।');
    if (subject.unit !== 'ANIMAL' || subject.sex === 'MALE') return fail(409, 'LACTATION_NOT_APPLICABLE', 'এটি এই প্রাণীর জন্য প্রযোজ্য নয়।');
  }
  if (input.pregnancyState !== undefined) {
    if (!['PREGNANT', 'NOT_PREGNANT'].includes(input.pregnancyState)) return fail(400, 'PREGNANCY_INVALID', 'গর্ভাবস্থার উত্তর সঠিক নয়।');
    if (subject.unit !== 'ANIMAL' || subject.sex === 'MALE') return fail(409, 'PREGNANCY_NOT_APPLICABLE', 'এটি এই প্রাণীর জন্য প্রযোজ্য নয়।');
  }
  if (input.pregnancyMonth !== undefined) {
    if (input.pregnancyState !== 'PREGNANT' || conceptionFromMonth(input.pregnancyMonth, todayKey()) === null) return fail(400, 'PREGNANCY_MONTH_INVALID', 'গর্ভের মাস ১ থেকে ১০-এর মধ্যে এবং শুধু গর্ভবতী হলে দিন।');
  }
  // Conception day: from the month given; a "not pregnant" answer clears it; a bare PREGNANT answer keeps it unknown (held until the month is given).
  const conceptionOn = input.pregnancyState === 'PREGNANT' ? (input.pregnancyMonth !== undefined ? new Date(`${conceptionFromMonth(input.pregnancyMonth, todayKey())}T00:00:00.000Z`) : null) : input.pregnancyState === 'NOT_PREGNANT' ? null : undefined;
  if (input.historyDeclaration !== undefined && !['NONE_GIVEN', 'SOME_GIVEN', 'UNKNOWN'].includes(input.historyDeclaration)) {
    return fail(400, 'DECLARATION_INVALID', 'ইতিহাসের উত্তর সঠিক নয়।');
  }

  await prisma.vaccinationSubjectSetup.upsert({
    where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } },
    create: { customerId, subjectKind: kind, subjectId: id, groupId: groupId ?? null, historyDeclaration: input.historyDeclaration ?? null, lactationState: input.lactationState ?? null, ...(input.pregnancyState ? { pregnancyState: input.pregnancyState, pregnancyAnsweredOn: new Date(`${todayKey()}T00:00:00.000Z`) } : {}), ...(conceptionOn !== undefined ? { conceptionOn } : {}), updatedByUserId: actorUserId },
    update: { ...(groupId ? { groupId } : {}), ...(input.historyDeclaration ? { historyDeclaration: input.historyDeclaration } : {}), ...(input.lactationState ? { lactationState: input.lactationState } : {}), ...(input.pregnancyState ? { pregnancyState: input.pregnancyState, pregnancyAnsweredOn: new Date(`${todayKey()}T00:00:00.000Z`) } : {}), ...(conceptionOn !== undefined ? { conceptionOn } : {}), updatedByUserId: actorUserId },
  });
  return getSetup(customerId, kind, id);
}

export async function loadDeclaration(kind: SubjectKind, id: string): Promise<HistoryDeclaration> {
  const row = await getPrisma().vaccinationSubjectSetup.findUnique({ where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } }, select: { historyDeclaration: true } });
  return row?.historyDeclaration ?? null;
}

// ── events ───────────────────────────────────────────────────────────────────

export interface RecordEventInput {
  diseaseCode: string;
  administeredOnKey: DateKey;
  doseNo?: number | null;
  productId?: string | null;
  batchNo?: string | null;
  expiryOnKey?: DateKey | null;
  doseText?: string | null;
  route?: string | null;
  site?: string | null;
  administeredByName?: string | null;
  coveredCount?: number | null;
  evidenceUploadId?: string | null;
  notes?: string | null;
  /** The day is a rough memory ("about 2 months ago"), not an exact one. */
  datePrecision?: 'EXACT' | 'APPROX';
  /** Optional vaccine name the owner typed. Kept as entered; never mapped to the product catalog automatically. */
  ownerTypedName?: string | null;
}

export interface EventView {
  id: string;
  diseaseCode: string;
  diseaseNameBn: string;
  administeredOnKey: DateKey;
  doseNo: number | null;
  productId: string | null;
  batchNo: string | null;
  coveredCount: number | null;
  source: 'OWNER' | 'TECHNICIAN' | 'VET' | 'IMPORTED';
  verification: 'UNVERIFIED' | 'VERIFIED' | 'REJECTED';
  notes: string | null;
  datePrecision: 'EXACT' | 'APPROX';
  ownerTypedName: string | null;
}

type EventRow = {
  id: string;
  administeredOn: Date;
  doseNo: number | null;
  productId: string | null;
  batchNo: string | null;
  coveredCount: number | null;
  source: EventView['source'];
  verification: EventView['verification'];
  notes: string | null;
  snapshotJson?: unknown;
  disease: { code: string; nameBn: string };
};

const snapField = (j: unknown, k: string): unknown => (j && typeof j === 'object' ? (j as Record<string, unknown>)[k] : undefined);

const toEventView = (r: EventRow): EventView => ({
  id: r.id,
  diseaseCode: r.disease.code,
  diseaseNameBn: r.disease.nameBn,
  administeredOnKey: keyFromDbDate(r.administeredOn),
  doseNo: r.doseNo,
  productId: r.productId,
  batchNo: r.batchNo,
  coveredCount: r.coveredCount,
  source: r.source,
  verification: r.verification,
  notes: r.notes,
  datePrecision: snapField(r.snapshotJson, 'datePrecision') === 'APPROX' ? 'APPROX' : 'EXACT',
  ownerTypedName: typeof snapField(r.snapshotJson, 'ownerTypedName') === 'string' ? (snapField(r.snapshotJson, 'ownerTypedName') as string) : null,
});

export const dedupeKeyFor = (kind: SubjectKind, subjectId: string, diseaseId: string, dateKey: DateKey, doseNo: number | null) =>
  `${kind}:${subjectId}:${diseaseId}:${dateKey}:${doseNo ?? 0}`;

export async function recordEvent(
  customerId: string,
  kind: SubjectKind,
  id: string,
  input: RecordEventInput,
  actor: Actor,
  now: Date = new Date(),
): Promise<FlowResult<EventView & { diseaseId: string }>> {
  const loaded = await loadSubject(customerId, kind, id, now);
  if (!loaded.ok) return loaded;
  const { subject, flockQuantity } = loaded.data;
  const prisma = getPrisma();
  const today = todayKey(now);

  if (!isDateKey(input.administeredOnKey)) return fail(400, 'DATE_INVALID', 'টিকার তারিখ সঠিক নয়।');
  if (input.administeredOnKey > today) return fail(400, 'DATE_IN_FUTURE', 'টিকার তারিখ ভবিষ্যতের হতে পারে না।');
  if (subject.birthKey && input.administeredOnKey < subject.birthKey) return fail(400, 'DATE_BEFORE_BIRTH', 'টিকার তারিখ জন্মের আগে হতে পারে না।');
  if (input.doseNo !== undefined && input.doseNo !== null && (!Number.isInteger(input.doseNo) || input.doseNo < 1)) return fail(400, 'DOSE_INVALID', 'ডোজ নম্বর ১ বা তার বেশি হতে হবে।');
  if (input.expiryOnKey && !isDateKey(input.expiryOnKey)) return fail(400, 'EXPIRY_INVALID', 'ভ্যাকসিনের মেয়াদ তারিখ সঠিক নয়।');
  if (input.coveredCount !== undefined && input.coveredCount !== null) {
    if (kind !== 'FLOCK') return fail(400, 'COVERED_COUNT_FLOCK_ONLY', 'সংখ্যা শুধু ফ্লকের জন্য।');
    if (!Number.isInteger(input.coveredCount) || input.coveredCount < 1 || (flockQuantity !== null && input.coveredCount > flockQuantity)) {
      return fail(400, 'COVERED_COUNT_INVALID', 'টিকা পাওয়া পাখির সংখ্যা ১ থেকে ফ্লকের মোট সংখ্যার মধ্যে হতে হবে।');
    }
  }

  const disease = await prisma.vaccineDisease.findUnique({ where: { code: input.diseaseCode } });
  if (!disease || disease.status === 'ARCHIVED') return fail(404, 'DISEASE_NOT_FOUND', 'রোগ পাওয়া যায়নি।');

  let snapshot: object | null = null;
  if (input.productId) {
    const p = await prisma.vaccineProduct.findUnique({ where: { id: input.productId } });
    if (!p) return fail(404, 'PRODUCT_NOT_FOUND', 'প্রোডাক্ট পাওয়া যায়নি।');
    if (!p.diseaseCodes.includes(input.diseaseCode)) return fail(409, 'PRODUCT_DISEASE_MISMATCH', 'প্রোডাক্টটি এই রোগের জন্য নয়।');
    snapshot = { brandNameEn: p.brandNameEn, genericNameEn: p.genericNameEn, labelVersion: p.labelVersion, registrationNumber: p.registrationNumber };
  }

  const typedName = input.ownerTypedName?.trim() ? input.ownerTypedName.trim().slice(0, 80) : null;
  if (typedName || input.datePrecision === 'APPROX') {
    snapshot = { ...(snapshot ?? {}), ...(typedName ? { ownerTypedName: typedName } : {}), ...(input.datePrecision === 'APPROX' ? { datePrecision: 'APPROX' } : {}) };
  }

  const dedupeKey = dedupeKeyFor(kind, id, disease.id, input.administeredOnKey, input.doseNo ?? null);
  const existing = await prisma.vaccinationEvent.findUnique({ where: { dedupeKey } });
  if (existing && !existing.deletedAt) return fail(409, 'DUPLICATE_EVENT', 'এই রোগের একই তারিখ ও ডোজের রেকর্ড আগে থেকেই আছে।');

  const isVet = actor.role === 'VET';
  const data = {
    customerId,
    subjectKind: kind,
    subjectId: id,
    diseaseId: disease.id,
    productId: input.productId ?? null,
    doseNo: input.doseNo ?? null,
    administeredOn: toDbDate(input.administeredOnKey),
    batchNo: input.batchNo?.trim() || null,
    expiryOn: input.expiryOnKey ? toDbDate(input.expiryOnKey) : null,
    doseText: input.doseText ?? null,
    route: input.route ?? null,
    site: input.site ?? null,
    administeredByUserId: actor.role === 'OWNER' ? null : actor.userId,
    administeredByName: input.administeredByName?.trim() || null,
    coveredCount: input.coveredCount ?? null,
    source: actor.role,
    verification: isVet ? ('VERIFIED' as const) : ('UNVERIFIED' as const),
    verifiedByUserId: isVet ? actor.userId : null,
    verifiedAt: isVet ? now : null,
    evidenceUploadId: input.evidenceUploadId ?? null,
    ...(snapshot ? { snapshotJson: snapshot } : {}),
    notes: input.notes?.trim() || null,
    dedupeKey,
    deletedAt: null,
  };
  // A previously soft-deleted record with the same key is revived instead of violating the unique key.
  const row = existing
    ? await prisma.vaccinationEvent.update({ where: { id: existing.id }, data, include: { disease: { select: { code: true, nameBn: true } } } })
    : await prisma.vaccinationEvent.create({ data, include: { disease: { select: { code: true, nameBn: true } } } });
  return ok({ ...toEventView(row as unknown as EventRow), diseaseId: disease.id });
}

export async function listEvents(customerId: string, kind: SubjectKind, id: string): Promise<EventView[]> {
  const rows = await getPrisma().vaccinationEvent.findMany({
    where: { customerId, subjectKind: kind, subjectId: id, deletedAt: null },
    orderBy: [{ administeredOn: 'desc' }, { createdAt: 'desc' }],
    include: { disease: { select: { code: true, nameBn: true } } },
  });
  return rows.map((r) => toEventView(r as unknown as EventRow));
}

/** Engine input events (rejected are filtered by the engine itself). */
export async function loadEngineEvents(kind: SubjectKind, id: string): Promise<EngineEvent[]> {
  const rows = await getPrisma().vaccinationEvent.findMany({
    where: { subjectKind: kind, subjectId: id, deletedAt: null },
    include: { disease: { select: { code: true } } },
  });
  return rows.map((r) => ({ id: r.id, diseaseCode: r.disease.code, administeredOnKey: keyFromDbDate(r.administeredOn), verification: r.verification }));
}

/** Vets verify or reject a record (e.g. after seeing the vaccine card). */
export async function verifyEvent(eventId: string, verdict: 'VERIFIED' | 'REJECTED', vetUserId: string, now: Date = new Date()): Promise<FlowResult<{ verification: string; subjectKind: SubjectKind; subjectId: string }>> {
  const prisma = getPrisma();
  const e = await prisma.vaccinationEvent.findFirst({ where: { id: eventId, deletedAt: null } });
  if (!e) return fail(404, 'EVENT_NOT_FOUND', 'রেকর্ড পাওয়া যায়নি।');
  await prisma.vaccinationEvent.update({ where: { id: eventId }, data: { verification: verdict, verifiedByUserId: vetUserId, verifiedAt: now } });
  return ok({ verification: verdict, subjectKind: e.subjectKind, subjectId: e.subjectId });
}

/** Owners may delete only their own unverified records. */
export async function deleteEvent(customerId: string, eventId: string, now: Date = new Date()): Promise<FlowResult<{ subjectKind: SubjectKind; subjectId: string }>> {
  const prisma = getPrisma();
  const e = await prisma.vaccinationEvent.findFirst({ where: { id: eventId, customerId, deletedAt: null } });
  if (!e) return fail(404, 'EVENT_NOT_FOUND', 'রেকর্ড পাওয়া যায়নি।');
  if (e.verification === 'VERIFIED') return fail(409, 'EVENT_VERIFIED', 'যাচাইকৃত রেকর্ড মোছা যায় না; ভেটেরিনারিয়ানের সাথে যোগাযোগ করুন।');
  await prisma.vaccinationEvent.update({ where: { id: eventId }, data: { deletedAt: now } });
  return ok({ subjectKind: e.subjectKind, subjectId: e.subjectId });
}

// ── legacy records (read-only, never mapped to diseases) ─────────────────────

export interface LegacyRecordView {
  source: 'VACCINE_RECORD';
  vaccineName: string;
  administeredOnKey: DateKey | null;
  scheduledOnKey: DateKey;
}

/** Older free-text records are shown as reference only; free text cannot be safely mapped to a disease. */
export async function listLegacyRecords(customerId: string, kind: SubjectKind, id: string): Promise<LegacyRecordView[]> {
  const prisma = getPrisma();
  if (kind === 'ANIMAL') {
    const rows = await prisma.vaccineRecord.findMany({ where: { customerId, animalId: id }, orderBy: { scheduledDate: 'desc' } });
    return rows.map((r) => ({ source: 'VACCINE_RECORD' as const, vaccineName: r.vaccineName, administeredOnKey: r.administeredDate ? keyFromDbDate(r.administeredDate) : null, scheduledOnKey: keyFromDbDate(r.scheduledDate) }));
  }
  return [];
}

