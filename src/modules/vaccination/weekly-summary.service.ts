/**
 * Admin overview of vaccination work for one week: what is scheduled in the next 7 days, what is overdue,
 * what was given in the last 7 days, and how many animals/flocks are covered by a vet-authorized vs a
 * system-released plan. Read-only; counts come straight from the plan items and recorded events.
 */
import { getPrisma } from '../../shared/database/prisma.js';

import { addDays, keyFromDbDate, todayKey, type DateKey } from './flock-age.rules.js';
import { isAutoReleasable, ownerState } from './plan.rules.js';

export interface DiseaseCount {
  code: string;
  nameBn: string;
  items: number;
  subjects: number;
}

export interface WeeklyRow {
  subjectKind: 'ANIMAL' | 'FLOCK';
  subjectId: string;
  subjectName: string;
  customerName: string;
  diseaseNameBn: string;
  doseNo: number | null;
  plannedOnKey: string;
  state: 'OVERDUE' | 'DUE' | 'UPCOMING';
  vetApproved: boolean;
}

export interface WeeklyVaccinationSummary {
  todayKey: string;
  /** Scheduled window: today … today+6. Given window: today-6 … today. */
  scheduleToKey: string;
  givenFromKey: string;
  scheduled: { items: number; animals: number; flocks: number; byDisease: DiseaseCount[] };
  overdue: { items: number; subjects: number };
  given: { events: number; animals: number; flocks: number; byDisease: DiseaseCount[] };
  coverage: { vetAuthorizedPlans: number; systemPlans: number; waitingForVet: number };
  rows: WeeklyRow[];
  rowsTruncated: boolean;
}

const MAX_ROWS = 300;
const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);

function tally(entries: Array<{ code: string; nameBn: string; subject: string }>): DiseaseCount[] {
  const m = new Map<string, { nameBn: string; items: number; subjects: Set<string> }>();
  for (const e of entries) {
    const cur = m.get(e.code) ?? { nameBn: e.nameBn, items: 0, subjects: new Set<string>() };
    cur.items++;
    cur.subjects.add(e.subject);
    m.set(e.code, cur);
  }
  return [...m.entries()].map(([code, v]) => ({ code, nameBn: v.nameBn, items: v.items, subjects: v.subjects.size })).sort((a, b) => b.items - a.items || a.nameBn.localeCompare(b.nameBn));
}

export async function adminWeeklySummary(now: Date = new Date()): Promise<WeeklyVaccinationSummary> {
  const prisma = getPrisma();
  const today = todayKey(now);
  const scheduleTo = addDays(today, 6) ?? today;
  const givenFrom = addDays(today, -6) ?? today;

  const [authorizedPlans, systemPlans, waiting, events] = await Promise.all([
    prisma.vaccinationPlan.findMany({
      where: { status: 'AUTHORIZED' },
      select: { id: true, customerId: true, subjectKind: true, subjectId: true, items: { where: { status: 'PLANNED' }, select: { plannedOn: true, windowEndOn: true, doseNo: true, disease: { select: { code: true, nameBn: true } } } } },
    }),
    prisma.vaccinationPlan.findMany({
      where: { status: 'DRAFT', createdByUserId: null, vetNoteBn: null },
      select: { id: true, customerId: true, subjectKind: true, subjectId: true, items: { where: { status: 'PLANNED' }, select: { plannedOn: true, windowEndOn: true, doseNo: true, engineStatus: true, disease: { select: { code: true, nameBn: true } } } } },
    }),
    prisma.vaccinationPlan.count({ where: { status: 'DRAFT', OR: [{ createdByUserId: { not: null } }, { items: { some: { status: 'DEFERRED' } } }] } }),
    prisma.vaccinationEvent.findMany({
      where: { deletedAt: null, administeredOn: { gte: toDbDate(givenFrom), lte: toDbDate(today) } },
      select: { subjectKind: true, subjectId: true, disease: { select: { code: true, nameBn: true } } },
    }),
  ]);

  // One plan per subject: a vet-authorized plan wins over a system draft.
  const authorizedSubjects = new Set(authorizedPlans.map((p) => `${p.subjectKind}:${p.subjectId}`));
  const used = [
    ...authorizedPlans.map((p) => ({ ...p, vetApproved: true, items: p.items.map((i) => ({ ...i, engineStatus: 'DUE' as string })) })),
    ...systemPlans.filter((p) => !authorizedSubjects.has(`${p.subjectKind}:${p.subjectId}`)).map((p) => ({ ...p, vetApproved: false })),
  ];

  type Flat = { subjectKind: 'ANIMAL' | 'FLOCK'; subjectId: string; customerId: string; code: string; nameBn: string; doseNo: number | null; plannedOnKey: string; state: WeeklyRow['state']; vetApproved: boolean };
  const flat: Flat[] = [];
  for (const p of used) {
    for (const i of p.items) {
      if (!p.vetApproved && !isAutoReleasable(i.engineStatus)) continue;
      const plannedOnKey = keyFromDbDate(i.plannedOn);
      const windowEndKey = i.windowEndOn ? keyFromDbDate(i.windowEndOn) : null;
      const state = ownerState({ status: 'PLANNED', plannedOnKey, windowEndKey }, today);
      if (state === 'DONE') continue;
      if (state === 'UPCOMING' && plannedOnKey > scheduleTo) continue;
      flat.push({ subjectKind: p.subjectKind, subjectId: p.subjectId, customerId: p.customerId, code: i.disease.code, nameBn: i.disease.nameBn, doseNo: i.doseNo, plannedOnKey, state, vetApproved: p.vetApproved });
    }
  }

  const overdue = flat.filter((f) => f.state === 'OVERDUE');
  const week = flat.filter((f) => f.state !== 'OVERDUE');
  const key = (f: { subjectKind: string; subjectId: string }) => `${f.subjectKind}:${f.subjectId}`;
  const distinct = (xs: Array<{ subjectKind: string; subjectId: string }>, kind: string) => new Set(xs.filter((x) => x.subjectKind === kind).map(key)).size;

  const sorted = [...flat].sort((a, b) => a.plannedOnKey.localeCompare(b.plannedOnKey) || a.nameBn.localeCompare(b.nameBn));
  const shown = sorted.slice(0, MAX_ROWS);
  const aIds = [...new Set(shown.filter((f) => f.subjectKind === 'ANIMAL').map((f) => f.subjectId))];
  const fIds = [...new Set(shown.filter((f) => f.subjectKind === 'FLOCK').map((f) => f.subjectId))];
  const cIds = [...new Set(shown.map((f) => f.customerId))];
  const [animals, flocks, owners] = await Promise.all([
    prisma.animal.findMany({ where: { id: { in: aIds } }, select: { id: true, name: true } }),
    prisma.flock.findMany({ where: { id: { in: fIds } }, select: { id: true, name: true } }),
    prisma.customerProfile.findMany({ where: { id: { in: cIds } }, select: { id: true, displayName: true } }),
  ]);
  const names = new Map<string, string>([...animals, ...flocks].map((r) => [r.id, r.name ?? '']));
  const ownerName = new Map(owners.map((o) => [o.id, o.displayName]));

  return {
    todayKey: today,
    scheduleToKey: scheduleTo,
    givenFromKey: givenFrom,
    scheduled: { items: week.length, animals: distinct(week, 'ANIMAL'), flocks: distinct(week, 'FLOCK'), byDisease: tally(week.map((f) => ({ code: f.code, nameBn: f.nameBn, subject: key(f) }))) },
    overdue: { items: overdue.length, subjects: new Set(overdue.map(key)).size },
    given: {
      events: events.length,
      animals: distinct(events, 'ANIMAL'),
      flocks: distinct(events, 'FLOCK'),
      byDisease: tally(events.map((e) => ({ code: e.disease.code, nameBn: e.disease.nameBn, subject: key(e) }))),
    },
    coverage: { vetAuthorizedPlans: authorizedPlans.length, systemPlans: used.filter((p) => !p.vetApproved).length, waitingForVet: waiting },
    rows: shown.map((f) => ({ subjectKind: f.subjectKind, subjectId: f.subjectId, subjectName: names.get(f.subjectId) ?? '', customerName: ownerName.get(f.customerId) ?? '', diseaseNameBn: f.nameBn, doseNo: f.doseNo, plannedOnKey: f.plannedOnKey, state: f.state, vetApproved: f.vetApproved })),
    rowsTruncated: sorted.length > MAX_ROWS,
  };
}
