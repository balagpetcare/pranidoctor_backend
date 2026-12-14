/**
 * Owner-facing deworming history: a dated list the farmer can keep adding to. Nothing is typed except an
 * optional medicine name; the target is the single catalogued one unless the catalog offers several.
 * Records are append-only (a wrong entry is hidden, never edited over).
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { todayKey, type DateKey } from '../vaccination/flock-age.rules.js';
import { loadSubject, type Actor } from '../vaccination/history.service.js';
import { approxDateKey, cleanTypedName, isWhenBucket, type WhenBucket } from '../vaccination/history-picker.rules.js';
import type { SubjectKind } from '../vaccination/subject.adapter.js';

import { listEvents, updateSetup, type DewormEventView } from './history.service.js';
import { recordEventAndSync } from './plan.service.js';

export interface DewormTargetOption {
  code: string;
  nameBn: string;
  nameEn: string;
}

export interface DewormHistoryView {
  targets: DewormTargetOption[];
  events: DewormEventView[];
  /** null = not answered. */
  declaration: 'NONE_GIVEN' | 'SOME_GIVEN' | 'UNKNOWN' | null;
}

export async function getDewormHistory(customerId: string, kind: SubjectKind, id: string, now: Date = new Date()): Promise<FlowResult<DewormHistoryView>> {
  const loaded = await loadSubject(customerId, kind, id, now);
  if (!loaded.ok) return loaded;
  const prisma = getPrisma();
  const [targets, events, setup] = await Promise.all([
    prisma.dewormTarget.findMany({ where: { status: { not: 'ARCHIVED' } }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { code: true, nameBn: true, nameEn: true } }),
    listEvents(customerId, kind, id),
    prisma.dewormSubjectSetup.findUnique({ where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } }, select: { historyDeclaration: true } }),
  ]);
  return ok({ targets, events, declaration: setup?.historyDeclaration ?? null });
}

export interface DewormEntryInput {
  /** Optional: when absent the entry is recorded against the main target of the catalog. */
  targetCode?: string | null;
  when?: WhenBucket | null;
  dateKey?: DateKey | null;
  typedName?: string | null;
  timesLastYear?: number | null;
}

export async function recordDewormEntry(customerId: string, kind: SubjectKind, id: string, input: DewormEntryInput, actor: Actor, now: Date = new Date()): Promise<FlowResult<DewormEventView>> {
  const loaded = await loadSubject(customerId, kind, id, now);
  if (!loaded.ok) return loaded;
  const prisma = getPrisma();

  let targetCode = input.targetCode ?? null;
  if (!targetCode) {
    // The owner only says when the last dose was given; the worm type is not asked. A dated entry without a
    // type is recorded against the first (main) target of the catalog.
    const first = await prisma.dewormTarget.findFirst({ where: { status: { not: 'ARCHIVED' } }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { code: true } });
    if (!first) return fail(409, 'NO_TARGET_CATALOG', 'কৃমিনাশকের তালিকা এখনো প্রস্তুত নয়।');
    targetCode = first.code;
  }

  const exact = input.dateKey ?? null;
  let dateKey: DateKey | null = exact;
  if (!dateKey && isWhenBucket(input.when)) dateKey = approxDateKey(input.when, todayKey(now), loaded.data.subject.birthKey);
  if (!dateKey) return fail(400, 'WHEN_REQUIRED', 'শেষ কবে দিয়েছেন তা বাছুন।');

  const r = await recordEventAndSync(
    customerId,
    kind,
    id,
    {
      targetCode,
      administeredOnKey: dateKey,
      datePrecision: exact ? 'EXACT' : 'APPROX',
      ownerTypedName: cleanTypedName(input.typedName),
      reportedTimesLastYear: input.timesLastYear ?? null,
    },
    actor,
    now,
  );
  if (!r.ok) return r;
  // Something has now been given — the whole-animal answer follows from the record.
  await updateSetup(customerId, kind, id, { historyDeclaration: 'SOME_GIVEN' }, actor.userId);
  return r;
}
