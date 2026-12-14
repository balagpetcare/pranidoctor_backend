/**
 * Deworming history: per-subject declaration, treatment events and the latest body weight.
 * Reads/writes are scoped by customerId. Owner-entered records are UNVERIFIED; a vet's own records are
 * VERIFIED; a vet can verify or reject others'. Subject loading is shared with the vaccination engine.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { createPrismaWeightStore } from '../animal-weight/index.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { keyFromDbDate, keyFromInstant, todayKey, type DateKey } from '../vaccination/flock-age.rules.js';
import type { HistoryDeclaration } from '../vaccination/engine.js';
import { loadSubject, type Actor } from '../vaccination/history.service.js';
import type { SubjectKind } from '../vaccination/subject.adapter.js';

import type { DewormEngineEvent, WeightRecord } from './deworming.engine.js';
import { pickLatestWeight } from './deworm.plan.rules.js';
import { assertProductUsable } from './product.service.js';

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);
const isDateKey = (s: unknown): s is DateKey => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Plausibility bound only (rejects typos like 5000 kg); not a clinical value. */
const MAX_WEIGHT_KG = 2000;

// ── setup (history declaration) ──────────────────────────────────────────────

export interface DewormSetupView {
  subjectKind: SubjectKind;
  subjectId: string;
  /** null = not answered yet (never read as "none given"). */
  historyDeclaration: HistoryDeclaration;
}

export async function getSetup(customerId: string, kind: SubjectKind, id: string): Promise<FlowResult<DewormSetupView>> {
  const s = await loadSubject(customerId, kind, id);
  if (!s.ok) return s;
  const row = await getPrisma().dewormSubjectSetup.findUnique({ where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } } });
  return ok({ subjectKind: kind, subjectId: id, historyDeclaration: row?.historyDeclaration ?? null });
}

export async function updateSetup(customerId: string, kind: SubjectKind, id: string, input: { historyDeclaration: 'NONE_GIVEN' | 'SOME_GIVEN' | 'UNKNOWN' }, actorUserId: string): Promise<FlowResult<DewormSetupView>> {
  const loaded = await loadSubject(customerId, kind, id);
  if (!loaded.ok) return loaded;
  if (!['NONE_GIVEN', 'SOME_GIVEN', 'UNKNOWN'].includes(input.historyDeclaration)) return fail(400, 'DECLARATION_INVALID', 'ইতিহাসের উত্তর সঠিক নয়।');
  await getPrisma().dewormSubjectSetup.upsert({
    where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } },
    create: { customerId, subjectKind: kind, subjectId: id, historyDeclaration: input.historyDeclaration, updatedByUserId: actorUserId },
    update: { historyDeclaration: input.historyDeclaration, updatedByUserId: actorUserId },
  });
  return getSetup(customerId, kind, id);
}

export async function loadDeclaration(kind: SubjectKind, id: string): Promise<HistoryDeclaration> {
  const row = await getPrisma().dewormSubjectSetup.findUnique({ where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } }, select: { historyDeclaration: true } });
  return row?.historyDeclaration ?? null;
}

// ── events ───────────────────────────────────────────────────────────────────

export interface RecordDewormEventInput {
  targetCode: string;
  administeredOnKey: DateKey;
  weightKg?: number | null;
  doseText?: string | null;
  /** Registered product used; unlocks the withdrawal check. Optional — without it withdrawal stays UNKNOWN. */
  productId?: string | null;
  batchNo?: string | null;
  administeredByName?: string | null;
  coveredCount?: number | null;
  notes?: string | null;
  datePrecision?: 'EXACT' | 'APPROX';
  /** Optional medicine name typed by the owner. */
  ownerTypedName?: string | null;
  /** Owner's rough count of treatments in the last 12 months. */
  reportedTimesLastYear?: number | null;
}

export interface DewormEventView {
  id: string;
  targetCode: string;
  targetNameBn: string;
  administeredOnKey: DateKey;
  weightKg: number | null;
  doseText: string | null;
  productId: string | null;
  batchNo: string | null;
  coveredCount: number | null;
  source: 'OWNER' | 'TECHNICIAN' | 'VET' | 'IMPORTED';
  verification: 'UNVERIFIED' | 'VERIFIED' | 'REJECTED';
  notes: string | null;
  datePrecision: 'EXACT' | 'APPROX';
  ownerTypedName: string | null;
  reportedTimesLastYear: number | null;
}

type EventRow = {
  id: string;
  administeredOn: Date;
  weightKg: { toString(): string } | null;
  doseText: string | null;
  productId: string | null;
  batchNo: string | null;
  coveredCount: number | null;
  source: DewormEventView['source'];
  verification: DewormEventView['verification'];
  notes: string | null;
  datePrecision: string;
  ownerTypedName: string | null;
  reportedTimesLastYear: number | null;
  target: { code: string; nameBn: string };
};

const toEventView = (r: EventRow): DewormEventView => ({
  id: r.id,
  targetCode: r.target.code,
  targetNameBn: r.target.nameBn,
  administeredOnKey: keyFromDbDate(r.administeredOn),
  weightKg: r.weightKg === null ? null : Number(r.weightKg.toString()),
  doseText: r.doseText,
  productId: r.productId,
  batchNo: r.batchNo,
  coveredCount: r.coveredCount,
  source: r.source,
  verification: r.verification,
  notes: r.notes,
  datePrecision: r.datePrecision === 'APPROX' ? 'APPROX' : 'EXACT',
  ownerTypedName: r.ownerTypedName,
  reportedTimesLastYear: r.reportedTimesLastYear,
});

export const dewormDedupeKey = (kind: SubjectKind, subjectId: string, targetId: string, dateKey: DateKey) => `${kind}:${subjectId}:${targetId}:${dateKey}`;

export async function recordEvent(
  customerId: string,
  kind: SubjectKind,
  id: string,
  input: RecordDewormEventInput,
  actor: Actor,
  now: Date = new Date(),
): Promise<FlowResult<DewormEventView & { targetId: string }>> {
  const loaded = await loadSubject(customerId, kind, id, now);
  if (!loaded.ok) return loaded;
  const { subject, flockQuantity } = loaded.data;
  const prisma = getPrisma();
  const today = todayKey(now);

  if (!isDateKey(input.administeredOnKey)) return fail(400, 'DATE_INVALID', 'কৃমিনাশকের তারিখ সঠিক নয়।');
  if (input.administeredOnKey > today) return fail(400, 'DATE_IN_FUTURE', 'কৃমিনাশকের তারিখ ভবিষ্যতের হতে পারে না।');
  if (subject.birthKey && input.administeredOnKey < subject.birthKey) return fail(400, 'DATE_BEFORE_BIRTH', 'কৃমিনাশকের তারিখ জন্মের আগে হতে পারে না।');
  if (input.weightKg !== undefined && input.weightKg !== null && (!Number.isFinite(input.weightKg) || input.weightKg <= 0 || input.weightKg > MAX_WEIGHT_KG)) {
    return fail(400, 'WEIGHT_INVALID', 'ওজন সঠিক নয়।');
  }
  if (input.coveredCount !== undefined && input.coveredCount !== null) {
    if (kind !== 'FLOCK') return fail(400, 'COVERED_COUNT_FLOCK_ONLY', 'সংখ্যা শুধু ফ্লকের জন্য।');
    if (!Number.isInteger(input.coveredCount) || input.coveredCount < 1 || (flockQuantity !== null && input.coveredCount > flockQuantity)) {
      return fail(400, 'COVERED_COUNT_INVALID', 'কৃমিনাশক পাওয়া পাখির সংখ্যা ১ থেকে ফ্লকের মোট সংখ্যার মধ্যে হতে হবে।');
    }
  }

  const target = await prisma.dewormTarget.findUnique({ where: { code: input.targetCode } });
  if (!target || target.status === 'ARCHIVED') return fail(404, 'TARGET_NOT_FOUND', 'কৃমিনাশকের ধরন পাওয়া যায়নি।');

  if (input.productId) {
    const usable = await assertProductUsable(input.productId, target.code, subject.groupCode ?? null, { reproductiveState: 'NOT_APPLICABLE', lactationState: 'NOT_APPLICABLE' }, now); // past treatment: the pregnancy/lactation gate is for choosing a product now
    if (!usable.ok) return usable;
  }

  const dedupeKey = dewormDedupeKey(kind, id, target.id, input.administeredOnKey);
  const existing = await prisma.dewormEvent.findUnique({ where: { dedupeKey } });
  if (existing && !existing.deletedAt) return fail(409, 'DUPLICATE_EVENT', 'এই তারিখে একই ধরনের কৃমিনাশকের রেকর্ড আগে থেকেই আছে।');

  const isVet = actor.role === 'VET';
  const data = {
    customerId,
    subjectKind: kind,
    subjectId: id,
    targetId: target.id,
    administeredOn: toDbDate(input.administeredOnKey),
    weightKg: input.weightKg ?? null,
    doseText: input.doseText?.trim() || null,
    productId: input.productId || null,
    batchNo: input.batchNo?.trim() || null,
    administeredByUserId: actor.role === 'OWNER' ? null : actor.userId,
    administeredByName: input.administeredByName?.trim() || null,
    coveredCount: input.coveredCount ?? null,
    source: actor.role,
    verification: isVet ? ('VERIFIED' as const) : ('UNVERIFIED' as const),
    verifiedByUserId: isVet ? actor.userId : null,
    verifiedAt: isVet ? now : null,
    notes: input.notes?.trim() || null,
    datePrecision: input.datePrecision === 'APPROX' ? 'APPROX' : 'EXACT',
    ownerTypedName: input.ownerTypedName?.trim() ? input.ownerTypedName.trim().slice(0, 80) : null,
    reportedTimesLastYear:
      typeof input.reportedTimesLastYear === 'number' && Number.isInteger(input.reportedTimesLastYear) && input.reportedTimesLastYear >= 1 && input.reportedTimesLastYear <= 99 ? input.reportedTimesLastYear : null,
    dedupeKey,
    deletedAt: null,
  };
  // A previously soft-deleted record with the same key is revived instead of violating the unique key.
  const row = existing
    ? await prisma.dewormEvent.update({ where: { id: existing.id }, data, include: { target: { select: { code: true, nameBn: true } } } })
    : await prisma.dewormEvent.create({ data, include: { target: { select: { code: true, nameBn: true } } } });
  return ok({ ...toEventView(row as unknown as EventRow), targetId: target.id });
}

export async function listEvents(customerId: string, kind: SubjectKind, id: string): Promise<DewormEventView[]> {
  const rows = await getPrisma().dewormEvent.findMany({
    where: { customerId, subjectKind: kind, subjectId: id, deletedAt: null },
    orderBy: [{ administeredOn: 'desc' }, { createdAt: 'desc' }],
    include: { target: { select: { code: true, nameBn: true } } },
  });
  return rows.map((r) => toEventView(r as unknown as EventRow));
}

/** Engine input events (rejected are filtered by the engine itself). */
export async function loadEngineEvents(kind: SubjectKind, id: string): Promise<DewormEngineEvent[]> {
  const rows = await getPrisma().dewormEvent.findMany({
    where: { subjectKind: kind, subjectId: id, deletedAt: null },
    include: { target: { select: { code: true } } },
  });
  return rows.map((r) => ({ id: r.id, targetCode: r.target.code, administeredOnKey: keyFromDbDate(r.administeredOn), verification: r.verification }));
}

export async function verifyEvent(eventId: string, verdict: 'VERIFIED' | 'REJECTED', vetUserId: string, now: Date = new Date()): Promise<FlowResult<{ verification: string; subjectKind: SubjectKind; subjectId: string }>> {
  const prisma = getPrisma();
  const e = await prisma.dewormEvent.findFirst({ where: { id: eventId, deletedAt: null } });
  if (!e) return fail(404, 'EVENT_NOT_FOUND', 'রেকর্ড পাওয়া যায়নি।');
  await prisma.dewormEvent.update({ where: { id: eventId }, data: { verification: verdict, verifiedByUserId: vetUserId, verifiedAt: now } });
  return ok({ verification: verdict, subjectKind: e.subjectKind, subjectId: e.subjectId });
}

/** Owners may delete only their own unverified records. */
export async function deleteEvent(customerId: string, eventId: string, now: Date = new Date()): Promise<FlowResult<{ subjectKind: SubjectKind; subjectId: string }>> {
  const prisma = getPrisma();
  const e = await prisma.dewormEvent.findFirst({ where: { id: eventId, customerId, deletedAt: null } });
  if (!e) return fail(404, 'EVENT_NOT_FOUND', 'রেকর্ড পাওয়া যায়নি।');
  if (e.verification === 'VERIFIED') return fail(409, 'EVENT_VERIFIED', 'যাচাইকৃত রেকর্ড মোছা যায় না; ভেটেরিনারিয়ানের সাথে যোগাযোগ করুন।');
  await prisma.dewormEvent.update({ where: { id: eventId }, data: { deletedAt: now } });
  return ok({ subjectKind: e.subjectKind, subjectId: e.subjectId });
}

// ── weight ───────────────────────────────────────────────────────────────────

/**
 * Newest recorded body weight with a known date, from the existing weight records plus weights noted on
 * deworming events. A weight without a date is ignored (its age cannot be judged). Flocks have none.
 */
export async function loadLatestWeight(kind: SubjectKind, id: string): Promise<WeightRecord | null> {
  const prisma = getPrisma();
  const candidates: Array<{ kg: number; measuredOnKey: string } | null> = [];

  if (kind === 'ANIMAL') {
    // The animal's confirmed weight (tape / known / AI) from the dedicated weight system; owner "estimates" never count.
    const [m] = await createPrismaWeightStore().listConfirmed(id, 1);
    if (m) candidates.push({ kg: m.kg, measuredOnKey: keyFromInstant(m.measuredAt) });
  }

  const ev = await prisma.dewormEvent.findFirst({
    where: { subjectKind: kind, subjectId: id, deletedAt: null, weightKg: { not: null }, verification: { not: 'REJECTED' } },
    orderBy: { administeredOn: 'desc' },
    select: { weightKg: true, administeredOn: true },
  });
  if (ev?.weightKg) candidates.push({ kg: Number(ev.weightKg.toString()), measuredOnKey: keyFromDbDate(ev.administeredOn) });

  const best = pickLatestWeight(candidates);
  return best ? { kg: best.kg, measuredOnKey: best.measuredOnKey } : null;
}
