import { getPrisma } from '../../shared/database/prisma.js';
import { customerAreaChain } from './provider.service.js';
import { checkHomePlan, dateKeyOf, dateOfKey, HOME_PLAN_DAYS, planRange, type HomePlanEntry } from './home-visit-plan.rules.js';
import { fail, ok, type FlowResult } from './result.js';
import { generateSlots, type Busy, type DatedWindow } from './schedule.rules.js';
import { getPolicy } from './settings.service.js';

const areaSelect = { id: true, name: true, nameBn: true, type: true, parent: { select: { name: true, nameBn: true } } } as const;
type AreaRow = { id: string; name: string; nameBn: string | null; type: string; parent: { name: string; nameBn: string | null } | null };

export type PlanArea = { id: string; name: string; nameBn: string; type: string; parentNameBn: string | null };
export type HomePlanDayView = { date: string; startMinute: number; endMinute: number; area: PlanArea; freeSlots: number };

const areaView = (a: AreaRow): PlanArea => ({
  id: a.id, name: a.name, nameBn: a.nameBn?.trim() || a.name, type: a.type,
  parentNameBn: a.parent ? a.parent.nameBn?.trim() || a.parent.name : null,
});

/**
 * Dated windows of a doctor. `null` means the doctor never made a plan, so the weekly hours apply.
 * Once a plan exists it is the only source of home-visit times, also when it has run out.
 */
export async function homeWindows(doctorProfileId: string, areaIds: readonly string[] | null, now: Date): Promise<DatedWindow[] | null> {
  const db = getPrisma();
  const { from } = planRange(now);
  const rows = await db.doctorHomeVisitSlot.findMany({
    where: { doctorProfileId, date: { gte: dateOfKey(from) }, ...(areaIds ? { areaId: { in: [...areaIds] } } : {}) },
    orderBy: [{ date: 'asc' }, { startMinute: 'asc' }],
    select: { date: true, startMinute: true, endMinute: true },
  });
  if (!rows.length && !await db.doctorHomeVisitSlot.findFirst({ where: { doctorProfileId }, select: { id: true } })) return null;
  return rows.map((r) => ({ dateKey: dateKeyOf(r.date), startMinute: r.startMinute, endMinute: r.endMinute }));
}

/** For search results: doctors with a plan, and the next day each one visits the customer's area. */
export async function homePlanDates(doctorIds: string[], areaIds: readonly string[], now = new Date()): Promise<{ planned: Set<string>; dates: Map<string, string[]> }> {
  const db = getPrisma();
  const [any, rows] = await Promise.all([
    db.doctorHomeVisitSlot.findMany({ where: { doctorProfileId: { in: doctorIds } }, distinct: ['doctorProfileId'], select: { doctorProfileId: true } }),
    db.doctorHomeVisitSlot.findMany({
      where: { doctorProfileId: { in: doctorIds }, areaId: { in: [...areaIds] }, date: { gte: dateOfKey(planRange(now).from) } },
      orderBy: [{ date: 'asc' }], select: { doctorProfileId: true, date: true },
    }),
  ]);
  const dates = new Map<string, string[]>();
  for (const r of rows) {
    const list = dates.get(r.doctorProfileId) ?? [];
    const key = dateKeyOf(r.date);
    if (!list.includes(key)) dates.set(r.doctorProfileId, [...list, key]);
  }
  return { planned: new Set(any.map((r) => r.doctorProfileId)), dates };
}

/** Upcoming plan with the number of still-free times in each window. */
export async function publicHomePlan(doctor: { id: string; userId: string }, now = new Date()): Promise<HomePlanDayView[]> {
  const rows = await getPrisma().doctorHomeVisitSlot.findMany({
    where: { doctorProfileId: doctor.id, date: { gte: dateOfKey(planRange(now).from) } },
    orderBy: [{ date: 'asc' }, { startMinute: 'asc' }],
    select: { date: true, startMinute: true, endMinute: true, area: { select: areaSelect } },
  });
  if (!rows.length) return [];
  const policy = await getPolicy();
  const { busyOf } = await import('./booking.service.js');
  const busy: Busy[] = await busyOf({ kind: 'DOCTOR', providerId: doctor.id, userId: doctor.userId }, now,
    new Date(now.getTime() + (HOME_PLAN_DAYS + 1) * 86_400_000), policy.slotMinutes);
  return rows.map((r) => ({
    date: dateKeyOf(r.date), startMinute: r.startMinute, endMinute: r.endMinute, area: areaView(r.area),
    freeSlots: generateSlots({
      windows: [], dated: [{ dateKey: dateKeyOf(r.date), startMinute: r.startMinute, endMinute: r.endMinute }],
      now, days: HOME_PLAN_DAYS, stepMinutes: policy.slotMinutes, lengthMinutes: policy.slotMinutes, busy,
      minLeadMinutes: policy.minLeadMinutes,
    }).length,
  }));
}

export type HomePlanView = { from: string; to: string; days: number; entries: HomePlanDayView[]; approvedAreas: PlanArea[] };

export async function getHomePlan(userId: string, now = new Date()): Promise<FlowResult<HomePlanView>> {
  const doctor = await getPrisma().doctorProfile.findUnique({
    where: { userId }, select: { id: true, userId: true, doctorProfileAreas: { select: { area: { select: areaSelect } }, orderBy: { priority: 'asc' } } },
  });
  if (!doctor) return fail(403, 'DOCTOR_ONLY', 'হোম ভিজিটের শিডিউল শুধু ডাক্তারদের জন্য।');
  return ok({
    ...planRange(now), days: HOME_PLAN_DAYS,
    entries: await publicHomePlan(doctor, now),
    approvedAreas: doctor.doctorProfileAreas.map((a) => areaView(a.area)),
  });
}

/** Replaces the plan from today on. Past days stay as history; existing bookings are not touched. */
export async function saveHomePlan(userId: string, input: HomePlanEntry[], now = new Date()): Promise<FlowResult<HomePlanView>> {
  const db = getPrisma();
  const doctor = await db.doctorProfile.findUnique({
    where: { userId }, select: { id: true, doctorProfileAreas: { select: { areaId: true } } },
  });
  if (!doctor) return fail(403, 'DOCTOR_ONLY', 'হোম ভিজিটের শিডিউল শুধু ডাক্তারদের জন্য।');
  const checked = checkHomePlan(input, now);
  if (!checked.ok) return fail(422, 'INVALID_PLAN', checked.message);

  const areaIds = [...new Set(checked.entries.map((e) => e.areaId))];
  const areas = await db.area.findMany({
    where: { id: { in: areaIds }, isActive: true, type: { in: ['DISTRICT', 'UPAZILA'] } }, select: { id: true },
  });
  if (areas.length !== areaIds.length) return fail(422, 'INVALID_AREA', 'এলাকা হিসেবে জেলা বা উপজেলা বেছে নিন।');
  const approved = new Set(doctor.doctorProfileAreas.map((a) => a.areaId));
  for (const areaId of areaIds) {
    if (!(await customerAreaChain({ areaId })).some((id) => approved.has(id))) {
      return fail(422, 'AREA_NOT_APPROVED', 'আপনার অনুমোদিত সেবা এলাকার বাইরে শিডিউল দেওয়া যাবে না।');
    }
  }
  await db.$transaction([
    db.doctorHomeVisitSlot.deleteMany({ where: { doctorProfileId: doctor.id, date: { gte: dateOfKey(planRange(now).from) } } }),
    db.doctorHomeVisitSlot.createMany({ data: checked.entries.map((e) => ({
      doctorProfileId: doctor.id, date: dateOfKey(e.date), startMinute: e.startMinute, endMinute: e.endMinute, areaId: e.areaId,
    })) }),
  ]);
  return getHomePlan(userId, now);
}
