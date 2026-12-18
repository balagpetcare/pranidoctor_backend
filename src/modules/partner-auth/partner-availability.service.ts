import { getPrisma } from '../../shared/database/prisma.js';

import { checkSchedule, dhakaNow, isWithinSchedule, type SlotInput } from './partner-schedule.rules.js';
import type { PartnerRole } from './partner-roles.js';
import { getPresence, setToggle } from '../service-flow/presence.service.js';
import { partnerReadiness, type RoleReadiness } from './partner-readiness.service.js';

export type AvailabilityResult<T> =
  | { ok: true; data: T }
  | { ok: false; httpStatus: number; code: string; message: string };

type ProfileRef = { kind: PartnerRole; id: string; active: boolean };

async function profilesOf(userId: string): Promise<ProfileRef[]> {
  const prisma = getPrisma();
  const [d, t, w] = await Promise.all([
    prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
    prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
    prisma.healthWorkerProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
  ]);
  const out: ProfileRef[] = [];
  if (d) out.push({ kind: 'DOCTOR', id: d.id, active: d.providerStatus === 'ACTIVE' });
  if (t) out.push({ kind: 'AI_TECHNICIAN', id: t.id, active: t.providerStatus === 'ACTIVE' });
  if (w) out.push({ kind: 'HEALTH_WORKER', id: w.id, active: w.providerStatus === 'ACTIVE' });
  return out;
}

export type AvailabilityView = {
  readiness: RoleReadiness[];
  profileActive: boolean;
  online: boolean;
  /** True when "now" (Dhaka) falls inside a scheduled slot. */
  withinSchedule: boolean;
  slots: SlotInput[];
  /** A timed "offline for N minutes" pause ends at this time. */
  offlineUntil: string | null;
  /** Doctor accepts emergency requests. */
  emergencyEnabled: boolean;
  canDoEmergency: boolean;
  busyWithEmergency: boolean;
  /** Minutes the app may offer when switching OFF (0 = until switched on again). */
  offlineOptionsMin: number[];
  heartbeatIntervalSec: number;
};

export async function getAvailability(userId: string): Promise<AvailabilityResult<AvailabilityView>> {
  const prisma = getPrisma();
  const profiles = await profilesOf(userId);
  if (profiles.length === 0) {
    return { ok: false, httpStatus: 409, code: 'NO_PROFILE', message: 'আগে সেবাদাতা হিসেবে আবেদন করুন।' };
  }
  const active = profiles.filter((p) => p.active);
  const [rows, presence] = await Promise.all([
    prisma.partnerScheduleSlot.findMany({
      where: { userId },
      orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
      select: { weekday: true, startMinute: true, endMinute: true },
    }),
    prisma.providerPresence.findMany({
          where: { OR: profiles.map((p) => ({ kind: p.kind, providerId: p.id })) },
          select: { isOnline: true, adminOnlineAllowed: true, kind: true, providerId: true },
        }),
  ]);
  const now = dhakaNow();
  const pv = await getPresence(userId);
  const pres = pv && pv.ok ? pv.data : null;
  return {
    ok: true,
    data: {
      readiness: (await partnerReadiness(userId)).map((r) => {
        const ref = active.find((p) => p.kind === r.role);
        const allowed = ref && presence.some((p) => p.kind === ref.kind && p.providerId === ref.id && p.adminOnlineAllowed);
        return ref && !allowed ? { ...r, ready: false, missing: [...r.missing, 'ADMIN_PERMISSION'] } : r;
      }),
      profileActive: active.length > 0,
      online: pres ? pres.toggleOn : presence.some((p) => p.isOnline && p.adminOnlineAllowed),
      withinSchedule: isWithinSchedule(rows, now.weekday, now.minute),
      slots: rows,
      offlineUntil: pres?.pausedUntil ?? null,
      emergencyEnabled: pres?.emergencyEnabled ?? false,
      canDoEmergency: pres?.canDoEmergency ?? false,
      busyWithEmergency: pres?.busyWithEmergency ?? false,
      offlineOptionsMin: pres?.offlineOptionsMin ?? [30, 60, 120, 0],
      heartbeatIntervalSec: pres?.heartbeatIntervalSec ?? 40,
    },
  };
}

/** Replaces the whole weekly schedule. */
export async function saveSchedule(
  userId: string,
  input: SlotInput[],
): Promise<AvailabilityResult<AvailabilityView>> {
  const profiles = await profilesOf(userId);
  if (profiles.length === 0) {
    return { ok: false, httpStatus: 409, code: 'NO_PROFILE', message: 'আগে সেবাদাতা হিসেবে আবেদন করুন।' };
  }
  const checked = checkSchedule(input);
  if (!checked.ok) return { ok: false, httpStatus: 422, code: 'INVALID_SCHEDULE', message: checked.message };
  const prisma = getPrisma();
  await prisma.$transaction([
    prisma.partnerScheduleSlot.deleteMany({ where: { userId } }),
    prisma.partnerScheduleSlot.createMany({ data: checked.slots.map((s) => ({ userId, ...s })) }),
  ]);
  return getAvailability(userId);
}

/**
 * Switches every ACTIVE profile of the user online/offline. OFF means no calls, messages or requests;
 * `offlineMinutes` makes the pause end by itself (0 / absent = until switched on again).
 */
export async function setOnline(
  userId: string,
  online: boolean,
  offlineMinutes?: number | null,
): Promise<AvailabilityResult<AvailabilityView>> {
  const profiles = await profilesOf(userId);
  if (profiles.length === 0) {
    return { ok: false, httpStatus: 409, code: 'NO_PROFILE', message: 'আগে সেবাদাতা হিসেবে আবেদন করুন।' };
  }
  const r = await setToggle(userId, online, offlineMinutes);
  if (!r.ok) return { ok: false, httpStatus: r.httpStatus, code: r.code, message: r.message };
  return getAvailability(userId);
}
