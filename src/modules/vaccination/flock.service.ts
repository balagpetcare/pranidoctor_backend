/**
 * Flock service (poultry / duck batches). Callers resolve and pass `customerId`; every query is
 * scoped to it, so one owner can never read or change another owner's flock.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';

import {
  computeFlockTiming,
  keyFromDbDate,
  todayKey,
  validateFlockInput,
  type DateKey,
} from './flock-age.rules.js';

export type FlockView = {
  id: string;
  name: string;
  groupCode: string;
  groupNameBn: string;
  speciesCode: string;
  farmId: string | null;
  quantity: number;
  placementDate: string;
  ageAtPlacementDays: number;
  /** Derived from the chick age the farmer gave — never asked. */
  hatchDate: string | null;
  /** Today's flock age in days (null only if the placement date is in the future). */
  ageDays: number | null;
  status: 'ACTIVE' | 'CLOSED';
  closedAt: string | null;
  notes: string | null;
};

type FlockRow = {
  id: string;
  name: string;
  farmId: string | null;
  quantity: number;
  placementDate: Date;
  ageAtPlacementDays: number;
  status: 'ACTIVE' | 'CLOSED';
  closedAt: Date | null;
  notes: string | null;
  group: { code: string; nameBn: string; speciesCode: string };
};

const withGroup = { group: { select: { code: true, nameBn: true, speciesCode: true } } } as const;

export function toFlockView(row: FlockRow, now: Date = new Date()): FlockView {
  const placementKey = keyFromDbDate(row.placementDate);
  const timing = computeFlockTiming({ placementKey, ageAtPlacementDays: row.ageAtPlacementDays }, todayKey(now));
  return {
    id: row.id,
    name: row.name,
    groupCode: row.group.code,
    groupNameBn: row.group.nameBn,
    speciesCode: row.group.speciesCode,
    farmId: row.farmId,
    quantity: row.quantity,
    placementDate: placementKey,
    ageAtPlacementDays: row.ageAtPlacementDays,
    hatchDate: timing?.hatchKey ?? null,
    ageDays: timing?.ageDays ?? null,
    status: row.status,
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    notes: row.notes,
  };
}

const toDbDate = (key: DateKey): Date => new Date(`${key}T00:00:00.000Z`);

async function ownedFarmOrFail(customerId: string, farmId: string): Promise<FlowResult<true>> {
  const farm = await getPrisma().farm.findFirst({ where: { id: farmId, customerId, active: true }, select: { id: true } });
  return farm ? ok(true as const) : fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
}

export type CreateFlockInput = {
  groupCode: string;
  name: string;
  quantity: number;
  /** YYYY-MM-DD — the day the chicks were brought to the farm. */
  placementDate: string;
  /** Chick age (days) on placementDate. */
  ageAtPlacementDays: number;
  farmId?: string | null;
  notes?: string | null;
};

export async function createFlock(customerId: string, input: CreateFlockInput, now: Date = new Date()): Promise<FlowResult<FlockView>> {
  const name = (input.name ?? '').trim();
  if (name.length === 0 || name.length > 120) return fail(400, 'NAME_INVALID', 'ফ্লকের নাম দিন (সর্বোচ্চ ১২০ অক্ষর)।');

  const v = validateFlockInput(input, todayKey(now));
  if (!v.ok) return fail(400, v.issues[0]!.code, v.issues.map((i) => i.messageBn).join(' '));

  const prisma = getPrisma();
  const group = await prisma.vaccinationGroup.findFirst({ where: { code: input.groupCode, status: 'PUBLISHED', unit: 'FLOCK' } });
  if (!group) return fail(404, 'GROUP_NOT_AVAILABLE', 'এই ধরনের ফ্লক এখনো চালু নয়।');

  if (input.farmId) {
    const farm = await ownedFarmOrFail(customerId, input.farmId);
    if (!farm.ok) return farm;
  }

  const row = await prisma.flock.create({
    data: {
      customerId,
      farmId: input.farmId ?? null,
      groupId: group.id,
      name,
      quantity: v.quantity,
      placementDate: toDbDate(v.placementKey),
      ageAtPlacementDays: v.ageAtPlacementDays,
      notes: input.notes?.trim() || null,
    },
    include: withGroup,
  });
  return ok(toFlockView(row, now));
}

export async function listFlocks(
  customerId: string,
  opts: { status?: 'ACTIVE' | 'CLOSED'; farmId?: string } = {},
  now: Date = new Date(),
): Promise<FlockView[]> {
  const rows = await getPrisma().flock.findMany({
    where: { customerId, deletedAt: null, ...(opts.status ? { status: opts.status } : {}), ...(opts.farmId ? { farmId: opts.farmId } : {}) },
    orderBy: [{ status: 'asc' }, { placementDate: 'desc' }],
    include: withGroup,
  });
  return rows.map((r) => toFlockView(r, now));
}

export async function getFlock(customerId: string, id: string, now: Date = new Date()): Promise<FlowResult<FlockView>> {
  const row = await getPrisma().flock.findFirst({ where: { id, customerId, deletedAt: null }, include: withGroup });
  return row ? ok(toFlockView(row, now)) : fail(404, 'FLOCK_NOT_FOUND', 'ফ্লক পাওয়া যায়নি।');
}

export type UpdateFlockInput = Partial<Pick<CreateFlockInput, 'name' | 'quantity' | 'placementDate' | 'ageAtPlacementDays' | 'farmId' | 'notes' | 'groupCode'>>;

export async function updateFlock(customerId: string, id: string, input: UpdateFlockInput, now: Date = new Date()): Promise<FlowResult<FlockView>> {
  const prisma = getPrisma();
  const cur = await prisma.flock.findFirst({ where: { id, customerId, deletedAt: null }, include: withGroup });
  if (!cur) return fail(404, 'FLOCK_NOT_FOUND', 'ফ্লক পাওয়া যায়নি।');
  if (cur.status === 'CLOSED') return fail(409, 'FLOCK_CLOSED', 'বন্ধ ফ্লক সম্পাদনা করা যায় না।');

  const quantity = input.quantity ?? cur.quantity;
  const placementDate = input.placementDate ?? keyFromDbDate(cur.placementDate);
  const age = input.ageAtPlacementDays ?? cur.ageAtPlacementDays;
  const v = validateFlockInput({ quantity, placementDate, ageAtPlacementDays: age }, todayKey(now));
  if (!v.ok) return fail(400, v.issues[0]!.code, v.issues.map((i) => i.messageBn).join(' '));

  const data: Record<string, unknown> = {
    quantity: v.quantity,
    placementDate: toDbDate(v.placementKey),
    ageAtPlacementDays: v.ageAtPlacementDays,
  };

  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length === 0 || name.length > 120) return fail(400, 'NAME_INVALID', 'ফ্লকের নাম দিন (সর্বোচ্চ ১২০ অক্ষর)।');
    data.name = name;
  }
  if (input.notes !== undefined) data.notes = input.notes?.trim() || null;
  if (input.farmId !== undefined) {
    if (input.farmId) {
      const farm = await ownedFarmOrFail(customerId, input.farmId);
      if (!farm.ok) return farm;
    }
    data.farmId = input.farmId;
  }
  if (input.groupCode !== undefined && input.groupCode !== cur.group.code) {
    // Moving between groups is only allowed within the same species (e.g. layer ↔ broiler mix-up fix).
    const next = await prisma.vaccinationGroup.findFirst({
      where: { code: input.groupCode, status: 'PUBLISHED', unit: 'FLOCK', speciesCode: cur.group.speciesCode },
    });
    if (!next) return fail(409, 'GROUP_CHANGE_NOT_ALLOWED', 'এই ধরনে পরিবর্তন করা যাবে না।');
    data.groupId = next.id;
  }

  const row = await prisma.flock.update({ where: { id }, data, include: withGroup });
  return ok(toFlockView(row, now));
}

/** Finish a batch (sold / culled / completed). History is kept. */
export async function closeFlock(customerId: string, id: string, now: Date = new Date()): Promise<FlowResult<FlockView>> {
  const prisma = getPrisma();
  const cur = await prisma.flock.findFirst({ where: { id, customerId, deletedAt: null } });
  if (!cur) return fail(404, 'FLOCK_NOT_FOUND', 'ফ্লক পাওয়া যায়নি।');
  if (cur.status === 'CLOSED') return fail(409, 'FLOCK_CLOSED', 'ফ্লক আগেই বন্ধ করা হয়েছে।');
  const row = await prisma.flock.update({ where: { id }, data: { status: 'CLOSED', closedAt: now }, include: withGroup });
  return ok(toFlockView(row, now));
}

/** Soft delete — vaccination history linked later must never dangle. */
export async function deleteFlock(customerId: string, id: string, now: Date = new Date()): Promise<FlowResult<{ id: string }>> {
  const prisma = getPrisma();
  const cur = await prisma.flock.findFirst({ where: { id, customerId, deletedAt: null }, select: { id: true } });
  if (!cur) return fail(404, 'FLOCK_NOT_FOUND', 'ফ্লক পাওয়া যায়নি।');
  await prisma.flock.update({ where: { id }, data: { deletedAt: now } });
  return ok({ id });
}
