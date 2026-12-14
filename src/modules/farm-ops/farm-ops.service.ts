/**
 * Farm operations service — farm profile, sheds, members (roles) and tasks.
 * Every call first resolves the caller's role on the farm (owner, or an ACTIVE member); no role = 404 (we do not
 * reveal that the farm exists). Writes follow the permission matrix in farm-ops.rules.ts.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { fail, ok, type FlowResult } from '../service-flow/result.js';
import { keyFromDbDate, todayKey } from '../vaccination/flock-age.rules.js';
import {
  can,
  canCompleteTask,
  canManageRole,
  memberPhoneKey,
  phoneVariants,
  FEED_SOURCES,
  OWNERSHIP_VALUES,
  WATER_SOURCES,
  type FarmAction,
  type FarmRole,
  type MemberRole,
} from './farm-ops.rules.js';

export interface Access {
  farmId: string;
  farmName: string;
  role: FarmRole;
  /** FarmMember id when the caller is a member (null for the owner). */
  memberId: string | null;
}

const NOT_FOUND = () => fail(404, 'FARM_NOT_FOUND', 'খামার পাওয়া যায়নি।');
const FORBIDDEN = () => fail(403, 'FORBIDDEN', 'এই কাজের অনুমতি আপনার নেই।');
const keyToDate = (key: string): Date => new Date(`${key}T00:00:00.000Z`);

/** Turn pending invites for this person's mobile number into active memberships. */
export async function claimInvites(customerId: string): Promise<void> {
  const prisma = getPrisma();
  const me = await prisma.customerProfile.findUnique({ where: { id: customerId }, select: { user: { select: { phone: true } } } });
  const key = me?.user.phone ? memberPhoneKey(me.user.phone) : null;
  if (!key) return;
  await prisma.farmMember.updateMany({
    where: { phone: { in: phoneVariants(key) }, status: 'INVITED' },
    data: { customerId, status: 'ACTIVE' },
  });
  // Invites are stored canonical; the variants above only guard old rows.
}

export async function resolveAccess(customerId: string, farmId: string): Promise<Access | null> {
  const prisma = getPrisma();
  const farm = await prisma.farm.findFirst({ where: { id: farmId, active: true }, select: { id: true, name: true, customerId: true } });
  if (!farm) return null;
  if (farm.customerId === customerId) return { farmId: farm.id, farmName: farm.name, role: 'OWNER', memberId: null };
  await claimInvites(customerId);
  const m = await prisma.farmMember.findFirst({ where: { farmId, customerId, status: 'ACTIVE' }, select: { id: true, role: true } });
  if (!m) return null;
  return { farmId: farm.id, farmName: farm.name, role: m.role as FarmRole, memberId: m.id };
}

async function guard(customerId: string, farmId: string, action: FarmAction): Promise<FlowResult<Access>> {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  if (!can(a.role, action)) return FORBIDDEN();
  return ok(a);
}

// ── My farms (as a member) ───────────────────────────────────────────────────

export async function listMemberFarms(customerId: string): Promise<Array<{ farmId: string; farmName: string; role: string }>> {
  await claimInvites(customerId);
  const rows = await getPrisma().farmMember.findMany({
    where: { customerId, status: 'ACTIVE', farm: { active: true } },
    select: { role: true, farm: { select: { id: true, name: true } } },
  });
  return rows.map((r) => ({ farmId: r.farm.id, farmName: r.farm.name, role: r.role }));
}

// ── Profile ──────────────────────────────────────────────────────────────────

export interface FarmProfileInput {
  capacityHead?: number | null | undefined;
  ownership?: string | null | undefined;
  licenseNo?: string | null | undefined;
  waterSource?: string | null | undefined;
  feedSource?: string | null | undefined;
  note?: string | null | undefined;
}

export async function getFarmProfile(customerId: string, farmId: string) {
  const g = await guard(customerId, farmId, 'VIEW_FARM');
  if (!g.ok) return g;
  const p = await getPrisma().farmProfile.findUnique({ where: { farmId } });
  return ok({
    role: g.data.role,
    profile: { capacityHead: p?.capacityHead ?? null, ownership: p?.ownership ?? null, licenseNo: p?.licenseNo ?? null, waterSource: p?.waterSource ?? null, feedSource: p?.feedSource ?? null, note: p?.note ?? null },
  });
}

const inList = (v: string | null | undefined, list: readonly string[]): boolean => v == null || list.includes(v);

export async function saveFarmProfile(customerId: string, farmId: string, input: FarmProfileInput) {
  const g = await guard(customerId, farmId, 'EDIT_PROFILE');
  if (!g.ok) return g;
  if (!inList(input.ownership, OWNERSHIP_VALUES) || !inList(input.waterSource, WATER_SOURCES) || !inList(input.feedSource, FEED_SOURCES)) {
    return fail(422, 'VALIDATION_ERROR', 'তথ্য সঠিক নয়');
  }
  const data = {
    capacityHead: input.capacityHead ?? null,
    ownership: input.ownership ?? null,
    licenseNo: input.licenseNo?.trim() || null,
    waterSource: input.waterSource ?? null,
    feedSource: input.feedSource ?? null,
    note: input.note?.trim() || null,
  };
  await getPrisma().farmProfile.upsert({ where: { farmId }, create: { farmId, ...data }, update: data });
  return ok({ saved: true });
}

// ── Sheds ────────────────────────────────────────────────────────────────────

export async function listSheds(customerId: string, farmId: string) {
  const g = await guard(customerId, farmId, 'VIEW_FARM');
  if (!g.ok) return g;
  const prisma = getPrisma();
  const sheds = await prisma.farmShed.findMany({ where: { farmId, isActive: true }, orderBy: { createdAt: 'asc' } });
  const counts = await prisma.animal.groupBy({ by: ['shedId'], where: { farmId, deletedAt: null, shedId: { not: null } }, _count: { _all: true } });
  const byShed = new Map(counts.map((c) => [c.shedId, c._count._all]));
  return ok({ sheds: sheds.map((s) => ({ id: s.id, name: s.name, capacityHead: s.capacityHead, animalCount: byShed.get(s.id) ?? 0 })) });
}

export async function createShed(customerId: string, farmId: string, input: { name: string; capacityHead?: number | null | undefined }) {
  const g = await guard(customerId, farmId, 'MANAGE_SHEDS');
  if (!g.ok) return g;
  const name = input.name.trim();
  if (!name) return fail(422, 'VALIDATION_ERROR', 'শেডের নাম দিন');
  const s = await getPrisma().farmShed.create({ data: { farmId, name, capacityHead: input.capacityHead ?? null } });
  return ok({ id: s.id });
}

export async function updateShed(customerId: string, farmId: string, shedId: string, input: { name?: string | undefined; capacityHead?: number | null | undefined; isActive?: boolean | undefined }) {
  const g = await guard(customerId, farmId, 'MANAGE_SHEDS');
  if (!g.ok) return g;
  const prisma = getPrisma();
  const shed = await prisma.farmShed.findFirst({ where: { id: shedId, farmId } });
  if (!shed) return fail(404, 'SHED_NOT_FOUND', 'শেড পাওয়া যায়নি।');
  const data: { name?: string; capacityHead?: number | null; isActive?: boolean } = {};
  if (input.name?.trim()) data.name = input.name.trim();
  if (input.capacityHead !== undefined) data.capacityHead = input.capacityHead;
  if (input.isActive !== undefined) data.isActive = input.isActive;
  await prisma.farmShed.update({ where: { id: shedId }, data });
  if (input.isActive === false) await prisma.animal.updateMany({ where: { shedId }, data: { shedId: null } });
  return ok({ saved: true });
}

/** Put animals of this farm into a shed (or out of every shed when shedId is null). */
export async function assignAnimalsToShed(customerId: string, farmId: string, shedId: string | null, animalIds: string[]) {
  const g = await guard(customerId, farmId, 'MANAGE_SHEDS');
  if (!g.ok) return g;
  const prisma = getPrisma();
  if (shedId) {
    const shed = await prisma.farmShed.findFirst({ where: { id: shedId, farmId, isActive: true }, select: { id: true } });
    if (!shed) return fail(404, 'SHED_NOT_FOUND', 'শেড পাওয়া যায়নি।');
  }
  const r = await prisma.animal.updateMany({ where: { id: { in: animalIds }, farmId, deletedAt: null }, data: { shedId } });
  return ok({ updated: r.count });
}

// ── Members ──────────────────────────────────────────────────────────────────

export async function listMembers(customerId: string, farmId: string) {
  const g = await guard(customerId, farmId, 'VIEW_FARM');
  if (!g.ok) return g;
  const rows = await getPrisma().farmMember.findMany({ where: { farmId, status: { not: 'REMOVED' } }, orderBy: { createdAt: 'asc' } });
  return ok({
    role: g.data.role,
    members: rows.map((m) => ({ id: m.id, phone: m.phone, displayName: m.displayName, role: m.role, status: m.status })),
  });
}

export async function inviteMember(customerId: string, farmId: string, input: { phone: string; displayName?: string | null | undefined; role: MemberRole }) {
  const g = await guard(customerId, farmId, 'MANAGE_MEMBERS');
  if (!g.ok) return g;
  if (!canManageRole(g.data.role, input.role)) return FORBIDDEN();
  const key = memberPhoneKey(input.phone);
  if (!key) return fail(422, 'PHONE_INVALID', 'মোবাইল নম্বর সঠিক নয়।');
  const prisma = getPrisma();
  const owner = await prisma.farm.findUnique({ where: { id: farmId }, select: { customer: { select: { user: { select: { phone: true } } } } } });
  const ownerKey = owner?.customer.user.phone ? memberPhoneKey(owner.customer.user.phone) : null;
  if (ownerKey === key) return fail(409, 'IS_OWNER', 'এটি খামার মালিকের নম্বর।');
  const existing = await prisma.farmMember.findUnique({ where: { farmId_phone: { farmId, phone: key } } });
  if (existing && existing.status !== 'REMOVED') return fail(409, 'ALREADY_MEMBER', 'এই নম্বর আগেই যোগ করা আছে।');
  const data = { displayName: input.displayName?.trim() || null, role: input.role, status: 'INVITED', customerId: null as string | null, invitedById: customerId };
  const m = existing
    ? await prisma.farmMember.update({ where: { id: existing.id }, data })
    : await prisma.farmMember.create({ data: { farmId, phone: key, ...data } });
  // The person may already have an account: claim right away so "invited" is not shown for no reason.
  const user = await prisma.user.findFirst({ where: { phone: { in: phoneVariants(key) } }, select: { customerProfile: { select: { id: true } } } });
  if (user?.customerProfile) {
    await prisma.farmMember.update({ where: { id: m.id }, data: { customerId: user.customerProfile.id, status: 'ACTIVE' } });
    return ok({ id: m.id, status: 'ACTIVE' as const });
  }
  return ok({ id: m.id, status: 'INVITED' as const });
}

export async function removeMember(customerId: string, farmId: string, memberId: string) {
  const g = await guard(customerId, farmId, 'MANAGE_MEMBERS');
  if (!g.ok) return g;
  const prisma = getPrisma();
  const m = await prisma.farmMember.findFirst({ where: { id: memberId, farmId, status: { not: 'REMOVED' } } });
  if (!m) return fail(404, 'MEMBER_NOT_FOUND', 'সদস্য পাওয়া যায়নি।');
  if (!canManageRole(g.data.role, m.role as MemberRole)) return FORBIDDEN();
  await prisma.farmMember.update({ where: { id: memberId }, data: { status: 'REMOVED' } });
  await prisma.farmTask.updateMany({ where: { assignedToMemberId: memberId, status: 'OPEN' }, data: { assignedToMemberId: null } });
  return ok({ removed: true });
}

// ── Tasks ────────────────────────────────────────────────────────────────────

export interface TaskView {
  id: string;
  title: string;
  detail: string | null;
  dueOn: string;
  overdue: boolean;
  status: string;
  assignedToMemberId: string | null;
  assignedToName: string | null;
  animalId: string | null;
  shedId: string | null;
  doneAt: string | null;
}

export async function listTasks(customerId: string, farmId: string, now: Date = new Date()) {
  const g = await guard(customerId, farmId, 'VIEW_FARM');
  if (!g.ok) return g;
  const prisma = getPrisma();
  const today = todayKey(now);
  const isWorker = g.data.role === 'WORKER';
  const rows = await prisma.farmTask.findMany({
    where: {
      farmId,
      ...(isWorker ? { OR: [{ assignedToMemberId: g.data.memberId }, { assignedToMemberId: null }] } : {}),
      OR: [{ status: 'OPEN' }, { status: 'DONE', doneAt: { gte: new Date(now.getTime() - 3 * 86400_000) } }],
    },
    orderBy: [{ status: 'asc' }, { dueOn: 'asc' }],
    take: 200,
  });
  const memberIds = [...new Set(rows.map((r) => r.assignedToMemberId).filter((x): x is string => !!x))];
  const members = memberIds.length ? await prisma.farmMember.findMany({ where: { id: { in: memberIds } }, select: { id: true, displayName: true, phone: true } }) : [];
  const names = new Map(members.map((m) => [m.id, m.displayName ?? m.phone]));
  const tasks: TaskView[] = rows.map((r) => {
    const due = keyFromDbDate(r.dueOn);
    return {
      id: r.id,
      title: r.title,
      detail: r.detail,
      dueOn: due,
      overdue: r.status === 'OPEN' && due < today,
      status: r.status,
      assignedToMemberId: r.assignedToMemberId,
      assignedToName: r.assignedToMemberId ? (names.get(r.assignedToMemberId) ?? null) : null,
      animalId: r.animalId,
      shedId: r.shedId,
      doneAt: r.doneAt ? r.doneAt.toISOString() : null,
    };
  });
  return ok({ role: g.data.role, todayKey: today, tasks });
}

export async function createTask(
  customerId: string,
  farmId: string,
  input: { title: string; detail?: string | null | undefined; dueOn: string; assignedToMemberId?: string | null | undefined; animalId?: string | null | undefined; shedId?: string | null | undefined },
) {
  const g = await guard(customerId, farmId, 'CREATE_TASK');
  if (!g.ok) return g;
  const title = input.title.trim();
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(input.dueOn)) return fail(422, 'VALIDATION_ERROR', 'তথ্য সঠিক নয়');
  const prisma = getPrisma();
  if (input.assignedToMemberId) {
    const m = await prisma.farmMember.findFirst({ where: { id: input.assignedToMemberId, farmId, status: 'ACTIVE' }, select: { id: true } });
    if (!m) return fail(422, 'MEMBER_NOT_FOUND', 'সদস্য পাওয়া যায়নি।');
  }
  if (input.animalId) {
    const a = await prisma.animal.findFirst({ where: { id: input.animalId, farmId, deletedAt: null }, select: { id: true } });
    if (!a) return fail(422, 'ANIMAL_NOT_FOUND', 'এই খামারে পশুটি নেই।');
  }
  const t = await prisma.farmTask.create({
    data: { farmId, title, detail: input.detail?.trim() || null, dueOn: keyToDate(input.dueOn), assignedToMemberId: input.assignedToMemberId ?? null, animalId: input.animalId ?? null, shedId: input.shedId ?? null, createdByCustomerId: customerId },
  });
  return ok({ id: t.id });
}

export async function completeTask(customerId: string, farmId: string, taskId: string) {
  const a = await resolveAccess(customerId, farmId);
  if (!a) return NOT_FOUND();
  const prisma = getPrisma();
  const t = await prisma.farmTask.findFirst({ where: { id: taskId, farmId } });
  if (!t) return fail(404, 'TASK_NOT_FOUND', 'কাজ পাওয়া যায়নি।');
  if (!canCompleteTask(a.role, t.assignedToMemberId !== null && t.assignedToMemberId === a.memberId, t.assignedToMemberId === null)) return FORBIDDEN();
  if (t.status === 'DONE') return ok({ done: true }); // safe to send twice
  if (t.status !== 'OPEN') return fail(409, 'TASK_CLOSED', 'এই কাজ আর খোলা নেই।');
  await prisma.farmTask.update({ where: { id: taskId }, data: { status: 'DONE', doneAt: new Date(), doneByCustomerId: customerId } });
  return ok({ done: true });
}

export async function cancelTask(customerId: string, farmId: string, taskId: string) {
  const g = await guard(customerId, farmId, 'CREATE_TASK');
  if (!g.ok) return g;
  const r = await getPrisma().farmTask.updateMany({ where: { id: taskId, farmId, status: 'OPEN' }, data: { status: 'CANCELLED' } });
  return r.count ? ok({ cancelled: true }) : fail(404, 'TASK_NOT_FOUND', 'কাজ পাওয়া যায়নি।');
}

// ── Summary (the numbers on the quick-action buttons) ────────────────────────

export async function farmSummary(customerId: string, farmId: string, now: Date = new Date()) {
  const g = await guard(customerId, farmId, 'VIEW_FARM');
  if (!g.ok) return g;
  const prisma = getPrisma();
  const today = keyToDate(todayKey(now));
  const isWorker = g.data.role === 'WORKER';
  const mine = isWorker ? { OR: [{ assignedToMemberId: g.data.memberId }, { assignedToMemberId: null }] } : {};
  const [animals, openTasks, overdueTasks, members, sheds] = await Promise.all([
    prisma.animal.count({ where: { farmId, deletedAt: null, status: 'ACTIVE' } }),
    prisma.farmTask.count({ where: { farmId, status: 'OPEN', ...mine } }),
    prisma.farmTask.count({ where: { farmId, status: 'OPEN', dueOn: { lt: today }, ...mine } }),
    prisma.farmMember.count({ where: { farmId, status: 'ACTIVE' } }),
    prisma.farmShed.count({ where: { farmId, isActive: true } }),
  ]);
  return ok({ role: g.data.role, farmName: g.data.farmName, animals, openTasks, overdueTasks, members, sheds });
}
