/** Owner-facing "what is due" list across all subjects: PLANNED items of AUTHORIZED plans only. */
import { getPrisma } from '../../shared/database/prisma.js';

import { addDays, keyFromDbDate, todayKey } from './flock-age.rules.js';

export interface UpcomingItem {
  planItemId: string;
  subjectKind: 'ANIMAL_PROFILE' | 'LIVESTOCK' | 'FLOCK';
  subjectId: string;
  subjectName: string;
  diseaseNameBn: string;
  doseNo: number | null;
  plannedOnKey: string;
  windowEndKey: string | null;
  /** Days from today; negative = overdue. */
  daysFromToday: number;
  overdue: boolean;
}

const DAY_MS = 86_400_000;

export async function listUpcomingForOwner(customerId: string, horizonDays = 45, now: Date = new Date()): Promise<UpcomingItem[]> {
  const prisma = getPrisma();
  const today = todayKey(now);
  const until = new Date(`${addDays(today, horizonDays)}T00:00:00.000Z`);
  const plans = await prisma.vaccinationPlan.findMany({
    where: { customerId, status: 'AUTHORIZED' },
    select: {
      subjectKind: true,
      subjectId: true,
      items: {
        where: { status: 'PLANNED', plannedOn: { lte: until } },
        select: { id: true, doseNo: true, plannedOn: true, windowEndOn: true, disease: { select: { nameBn: true } } },
      },
    },
  });
  if (plans.every((p) => p.items.length === 0)) return [];

  const ids = (kind: string) => plans.filter((p) => p.subjectKind === kind && p.items.length > 0).map((p) => p.subjectId);
  const [animals, stock, flocks] = await Promise.all([
    prisma.animalProfile.findMany({ where: { id: { in: ids('ANIMAL_PROFILE') } }, select: { id: true, name: true } }),
    prisma.livestock.findMany({ where: { id: { in: ids('LIVESTOCK') } }, select: { id: true, name: true } }),
    prisma.flock.findMany({ where: { id: { in: ids('FLOCK') } }, select: { id: true, name: true } }),
  ]);
  const names = new Map<string, string>([...animals, ...stock, ...flocks].map((r) => [r.id, r.name]));
  const todayMs = new Date(`${today}T00:00:00.000Z`).getTime();

  const out: UpcomingItem[] = [];
  for (const p of plans) {
    for (const i of p.items) {
      const due = keyFromDbDate(i.plannedOn);
      const days = Math.round((new Date(`${due}T00:00:00.000Z`).getTime() - todayMs) / DAY_MS);
      out.push({
        planItemId: i.id,
        subjectKind: p.subjectKind,
        subjectId: p.subjectId,
        subjectName: names.get(p.subjectId) ?? '',
        diseaseNameBn: i.disease.nameBn,
        doseNo: i.doseNo,
        plannedOnKey: due,
        windowEndKey: i.windowEndOn ? keyFromDbDate(i.windowEndOn) : null,
        daysFromToday: days,
        overdue: days < 0,
      });
    }
  }
  return out.sort((a, b) => a.plannedOnKey.localeCompare(b.plannedOnKey));
}
