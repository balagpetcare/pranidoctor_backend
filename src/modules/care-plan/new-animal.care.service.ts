import { getPrisma } from '../../shared/database/prisma.js';

import { buildNewAnimalCareTimeline, careTodayKey, type NewAnimalCareTimeline } from './new-animal.care.js';
import { loadNewAnimalPolicy } from './new-animal.service.js';
import type { NewAnimalPolicy } from './new-animal.rules.js';
import type { DateKey } from '../vaccination/flock-age.rules.js';

export interface NewAnimalCareView {
  ok: true;
  animalId: string;
  animalLabel: string;
  policy: NewAnimalPolicy;
  timeline: NewAnimalCareTimeline;
}

export interface NewAnimalCareError {
  ok: false;
  code: string;
  message: string;
  httpStatus: number;
}

/** ISO date (UTC) from a stored timestamp, so the day matches the DB's @db.Date columns. */
function dateKeyOf(value: Date | null): DateKey | null {
  if (value === null) return null;
  return value.toISOString().slice(0, 10);
}

/**
 * The new-animal care steps for one animal: registration, the deworming wait,
 * the dewormer, the vaccine gap and vaccination. Everything is derived from the
 * admin policy and the animal's own records — nothing is guessed.
 */
export async function getNewAnimalCare(
  customerId: string,
  animalId: string,
  now: Date = new Date(),
): Promise<NewAnimalCareView | NewAnimalCareError> {
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({
    where: { id: animalId, ownerId: customerId, deletedAt: null },
    select: { id: true, name: true, tagNumber: true, createdAt: true },
  });
  if (!animal) {
    return { ok: false, code: 'ANIMAL_NOT_FOUND', message: 'প্রাণী পাওয়া যায়নি', httpStatus: 404 };
  }

  const [policy, lastDeworm] = await Promise.all([
    loadNewAnimalPolicy(),
    prisma.dewormEvent.findFirst({
      where: {
        customerId,
        subjectKind: 'ANIMAL',
        subjectId: animalId,
        deletedAt: null,
        verification: { not: 'REJECTED' },
      },
      orderBy: { administeredOn: 'desc' },
      select: { administeredOn: true },
    }),
  ]);

  const timeline = buildNewAnimalCareTimeline({
    today: careTodayKey(now),
    registrationKey: dateKeyOf(animal.createdAt),
    lastDewormKey: dateKeyOf(lastDeworm?.administeredOn ?? null),
    policy,
  });

  return {
    ok: true,
    animalId: animal.id,
    animalLabel: [animal.name, animal.tagNumber].filter((v): v is string => Boolean(v)).join(' · '),
    policy,
    timeline,
  };
}
