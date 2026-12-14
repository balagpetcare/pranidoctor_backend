/** Owner-facing "what is due" list across all subjects: PLANNED items of AUTHORIZED plans only. */
import { getPrisma } from '../../shared/database/prisma.js';

import { addDays, todayKey } from './flock-age.rules.js';
import { getOwnerPlan } from './plan.service.js';

export interface UpcomingItem {
  planItemId: string;
  subjectKind: 'ANIMAL' | 'FLOCK';
  subjectId: string;
  subjectName: string;
  imageUrl: string | null;
  diseaseNameBn: string;
  doseNo: number | null;
  plannedOnKey: string;
  windowEndKey: string | null;
  /** Days from today; negative = overdue. */
  daysFromToday: number;
  overdue: boolean;
}

const DAY_MS = 86_400_000;

export async function listUpcomingForOwner(
  customerId: string,
  horizonDays = 45,
  now: Date = new Date()
): Promise<UpcomingItem[]> {
  const prisma = getPrisma();
  const today = todayKey(now);
  const until = new Date(`${addDays(today, horizonDays)}T00:00:00.000Z`);
  const [animals, flocks] = await Promise.all([
    prisma.animal.findMany({
      where: { ownerId: customerId, deletedAt: null },
      select: {
        id: true,
        name: true,
        photos: {
          orderBy: { sortOrder: 'asc' },
          take: 1,
          select: { url: true },
        },
      },
    }),
    prisma.flock.findMany({
      where: { customerId, deletedAt: null },
      select: { id: true, name: true },
    }),
  ]);
  const subjects = [
    ...animals.map((a) => ({
      kind: 'ANIMAL' as const,
      id: a.id,
      name: a.name ?? '',
      imageUrl: a.photos[0]?.url ?? null,
    })),
    ...flocks.map((f) => ({
      kind: 'FLOCK' as const,
      id: f.id,
      name: f.name ?? '',
      imageUrl: null,
    })),
  ];
  const todayMs = new Date(`${today}T00:00:00.000Z`).getTime();
  const out: UpcomingItem[] = [];

  // Read the same owner-visible plan used by the subject page. This includes a safe system draft
  // when setup is complete, while still preferring a vet-authorized plan when one exists.
  for (let start = 0; start < subjects.length; start += 20) {
    const batch = subjects.slice(start, start + 20);
    const plans = await Promise.all(
      batch.map(async (s) => ({
        subject: s,
        result: await getOwnerPlan(customerId, s.kind, s.id, now),
      }))
    );
    for (const { subject, result } of plans) {
      if (!result.ok || !result.data.available) continue;
      for (const i of result.data.items) {
        if (i.state === 'DONE') continue;
        const due = i.plannedOnKey;
        const dueMs = new Date(`${due}T00:00:00.000Z`).getTime();
        if (dueMs > until.getTime()) continue;
        const days = Math.round((dueMs - todayMs) / DAY_MS);
        out.push({
          planItemId: i.id,
          subjectKind: subject.kind,
          subjectId: subject.id,
          subjectName: subject.name,
          imageUrl: subject.imageUrl,
          diseaseNameBn: i.diseaseNameBn,
          doseNo: i.doseNo,
          plannedOnKey: due,
          windowEndKey: i.windowEndKey,
          daysFromToday: days,
          overdue: days < 0,
        });
      }
    }
  }
  return out.sort((a, b) => a.plannedOnKey.localeCompare(b.plannedOnKey));
}
