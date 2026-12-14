/**
 * "What was already given" picker for vaccines: the list of diseases comes from the catalog for the animal's
 * species/group (nothing is typed by the farmer), and a whole sheet of answers is saved in one call.
 * Records are append-only: answering again adds new dated rows; earlier rows are kept.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import { todayKey, type DateKey } from './flock-age.rules.js';
import { listEvents, loadSubject, updateSetup, type Actor } from './history.service.js';
import { approxDateKey, cleanTypedName, deriveDeclaration, isWhenBucket, type PickerAnswer, type WhenBucket } from './history-picker.rules.js';
import { recordEventAndSync } from './plan.service.js';
import type { SubjectKind } from './subject.adapter.js';

export interface PickerDisease {
  code: string;
  nameBn: string;
  nameEn: string;
  /** Most recent recorded dose for this animal, if any. */
  last: { dateKey: DateKey; approx: boolean; typedName: string | null } | null;
}

export interface HistoryOptions {
  diseases: PickerDisease[];
  /** false = the catalog has no disease list for this species/group yet. */
  catalogReady: boolean;
  needsGroupSelection: boolean;
  recordedCount: number;
}

export async function getHistoryOptions(customerId: string, kind: SubjectKind, id: string, now: Date = new Date()): Promise<FlowResult<HistoryOptions>> {
  const loaded = await loadSubject(customerId, kind, id, now);
  if (!loaded.ok) return loaded;
  const s = loaded.data.subject;
  const prisma = getPrisma();

  const groupWhere = s.groupCode
    ? { code: s.groupCode }
    : s.speciesCode
      ? { speciesCode: s.speciesCode, unit: s.unit }
      : null;

  let rows: Array<{ sortOrder: number; status: string; disease: { id: string; code: string; nameBn: string; nameEn: string; status: string; sortOrder: number } }> = [];
  if (groupWhere) {
    rows = await prisma.vaccinationGroupDisease.findMany({
      where: { status: { not: 'ARCHIVED' }, disease: { status: { not: 'ARCHIVED' } }, group: { ...groupWhere, status: { not: 'ARCHIVED' } } },
      include: { disease: { select: { id: true, code: true, nameBn: true, nameEn: true, status: true, sortOrder: true } } },
    });
  }

  // De-duplicate across groups (e.g. dairy and meat cattle share diseases); published entries first.
  const byCode = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const prev = byCode.get(r.disease.code);
    if (!prev || (prev.status !== 'PUBLISHED' && r.status === 'PUBLISHED')) byCode.set(r.disease.code, r);
  }
  const ordered = [...byCode.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.disease.sortOrder - b.disease.sortOrder || a.disease.code.localeCompare(b.disease.code));

  const events = await listEvents(customerId, kind, id);
  const lastByCode = new Map<string, PickerDisease['last']>();
  for (const e of events) {
    // listEvents is newest first.
    if (!lastByCode.has(e.diseaseCode)) lastByCode.set(e.diseaseCode, { dateKey: e.administeredOnKey, approx: e.datePrecision === 'APPROX', typedName: e.ownerTypedName });
  }

  return ok({
    diseases: ordered.map((r) => ({ code: r.disease.code, nameBn: r.disease.nameBn, nameEn: r.disease.nameEn, last: lastByCode.get(r.disease.code) ?? null })),
    catalogReady: ordered.length > 0,
    needsGroupSelection: s.groupResolution === 'NEEDS_SELECTION',
    recordedCount: events.length,
  });
}

export interface PickerEntry {
  diseaseCode: string;
  answer: PickerAnswer;
  /** Rough memory ("how long ago"). */
  when?: WhenBucket | null;
  /** Exact day, when the owner knows it. Wins over `when`. */
  dateKey?: DateKey | null;
  /** Optional vaccine name typed by the owner. */
  typedName?: string | null;
}

export interface BatchResult {
  recorded: number;
  skipped: number;
  failed: Array<{ diseaseCode: string; code: string }>;
  declaration: 'NONE_GIVEN' | 'SOME_GIVEN' | 'UNKNOWN';
}

export async function recordHistoryBatch(customerId: string, kind: SubjectKind, id: string, entries: PickerEntry[], actor: Actor, now: Date = new Date()): Promise<FlowResult<BatchResult>> {
  const opts = await getHistoryOptions(customerId, kind, id, now);
  if (!opts.ok) return opts;
  if (entries.length === 0) return fail(400, 'NO_ENTRIES', 'কোনো উত্তর দেওয়া হয়নি।');
  const loaded = await loadSubject(customerId, kind, id, now);
  if (!loaded.ok) return loaded;
  const birthKey = loaded.data.subject.birthKey;
  const today = todayKey(now);
  const allowed = new Set(opts.data.diseases.map((d) => d.code));

  let recorded = 0;
  let skipped = 0;
  const failed: BatchResult['failed'] = [];

  for (const e of entries) {
    if (!allowed.has(e.diseaseCode)) {
      failed.push({ diseaseCode: e.diseaseCode, code: 'DISEASE_NOT_LISTED' });
      continue;
    }
    if (e.answer !== 'GIVEN') continue;

    const exact = e.dateKey ?? null;
    let dateKey: DateKey | null = exact;
    if (!dateKey && isWhenBucket(e.when)) dateKey = approxDateKey(e.when, today, birthKey);
    if (!dateKey) {
      failed.push({ diseaseCode: e.diseaseCode, code: 'WHEN_REQUIRED' });
      continue;
    }
    const r = await recordEventAndSync(
      customerId,
      kind,
      id,
      { diseaseCode: e.diseaseCode, administeredOnKey: dateKey, datePrecision: exact ? 'EXACT' : 'APPROX', ownerTypedName: cleanTypedName(e.typedName) },
      actor,
      now,
    );
    if (r.ok) recorded += 1;
    else if (r.code === 'DUPLICATE_EVENT') skipped += 1;
    else failed.push({ diseaseCode: e.diseaseCode, code: r.code });
  }

  const answers = entries.filter((e) => allowed.has(e.diseaseCode)).map((e) => e.answer);
  const declaration = deriveDeclaration(answers, opts.data.diseases.length, opts.data.recordedCount + recorded);

  const setup = await getPrisma().vaccinationSubjectSetup.findUnique({ where: { subjectKind_subjectId: { subjectKind: kind, subjectId: id } }, select: { historyDeclaration: true } });
  const existing = setup?.historyDeclaration ?? null;
  // An "unknown" sheet never overwrites an earlier, firmer answer.
  if (declaration !== 'UNKNOWN' || existing === null) {
    await updateSetup(customerId, kind, id, { historyDeclaration: declaration }, actor.userId);
  }
  return ok({ recorded, skipped, failed, declaration });
}
