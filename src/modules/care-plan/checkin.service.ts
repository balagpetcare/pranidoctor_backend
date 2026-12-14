/**
 * Daily check-in service — the owner's one-tap condition report for an animal.
 * One row per animal per Asia/Dhaka calendar day; saving again the same day replaces it.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { todayKey } from '../vaccination/flock-age.rules.js';

import { adviceFor, DEFAULT_CHECKIN_POLICY, normalizeCheckin, type CheckinAdvice, type CheckinStatus } from './checkin.rules.js';

export interface CheckinView {
  dayKey: string;
  status: CheckinStatus;
  signs: string[];
  advice: CheckinAdvice;
}

export function toCheckinView(row: { dayKey: string; status: string; signs: string[] }): CheckinView {
  const status = row.status as CheckinStatus;
  return { dayKey: row.dayKey, status, signs: row.signs, advice: adviceFor(status, DEFAULT_CHECKIN_POLICY) };
}

export async function saveCheckin(customerId: string, animalId: string, raw: { status?: unknown; signs?: unknown; note?: unknown }, now: Date = new Date()): Promise<FlowResult<CheckinView>> {
  const input = normalizeCheckin(raw);
  if (!input) return fail(422, 'VALIDATION_ERROR', 'তথ্য সঠিক নয়');
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({ where: { id: animalId, ownerId: customerId, deletedAt: null }, select: { id: true } });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'প্রাণী পাওয়া যায়নি।');
  const dayKey = todayKey(now);
  const row = await prisma.animalDailyCheckin.upsert({
    where: { animalId_dayKey: { animalId, dayKey } },
    create: { animalId, ownerId: customerId, dayKey, status: input.status, signs: input.signs, note: input.note },
    update: { status: input.status, signs: input.signs, note: input.note },
    select: { dayKey: true, status: true, signs: true },
  });
  return ok(toCheckinView(row));
}

export async function getTodayCheckin(customerId: string, animalId: string, now: Date = new Date()): Promise<FlowResult<CheckinView | null>> {
  const prisma = getPrisma();
  const animal = await prisma.animal.findFirst({ where: { id: animalId, ownerId: customerId, deletedAt: null }, select: { id: true } });
  if (!animal) return fail(404, 'ANIMAL_NOT_FOUND', 'প্রাণী পাওয়া যায়নি।');
  const row = await prisma.animalDailyCheckin.findUnique({ where: { animalId_dayKey: { animalId, dayKey: todayKey(now) } }, select: { dayKey: true, status: true, signs: true } });
  return ok(row ? toCheckinView(row) : null);
}
