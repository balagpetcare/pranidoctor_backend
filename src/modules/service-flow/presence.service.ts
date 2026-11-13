import type { ProviderKind } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { presenceState, toggleUpdate } from './presence.rules.js';
import { providersOfUser } from './provider.service.js';
import { fail, ok, type FlowResult } from './result.js';
import { getPolicy } from './settings.service.js';

export type PresenceView = {
  toggleOn: boolean;
  active: boolean;
  pausedUntil: string | null;
  emergencyEnabled: boolean;
  canDoEmergency: boolean;
  busyWithEmergency: boolean;
  offlineOptionsMin: number[];
  heartbeatIntervalSec: number;
};

const activeRefs = async (userId: string) => (await providersOfUser(userId)).filter((r) => r.active);

export async function getPresence(userId: string, now = new Date()): Promise<FlowResult<PresenceView>> {
  const refs = await activeRefs(userId);
  if (refs.length === 0) return fail(409, 'NOT_APPROVED', 'অনুমোদন পাওয়ার পর অনলাইন হতে পারবেন।');
  const policy = await getPolicy();
  const rows = await getPrisma().providerPresence.findMany({ where: { OR: refs.map((r) => ({ kind: r.kind, providerId: r.providerId })) } });
  const states = rows.map((r) => presenceState(r, now, policy.heartbeatStaleSec));
  const pausedUntil = states.map((s) => s.pausedUntil).filter((d): d is Date => d !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return ok({
    toggleOn: states.some((s) => s.toggleOn),
    active: states.some((s) => s.active),
    pausedUntil: pausedUntil?.toISOString() ?? null,
    emergencyEnabled: rows.some((r) => r.emergencyEnabled),
    canDoEmergency: refs.some((r) => r.kind === 'DOCTOR'),
    busyWithEmergency: rows.some((r) => !!r.activeEmergencyRequestId),
    offlineOptionsMin: policy.offlineOptionsMin,
    heartbeatIntervalSec: Math.max(15, Math.floor(policy.heartbeatStaleSec / 3)),
  });
}

/** Toggle ON/OFF for every approved profile of the user. OFF = no calls, messages or requests. */
export async function setToggle(userId: string, online: boolean, offlineMinutes?: number | null, now = new Date()): Promise<FlowResult<PresenceView>> {
  const refs = await activeRefs(userId);
  if (refs.length === 0) return fail(409, 'NOT_APPROVED', 'অনুমোদন পাওয়ার পর অনলাইন হতে পারবেন।');
  const policy = await getPolicy();
  const upd = toggleUpdate(online, offlineMinutes, now, policy.offlineOptionsMin);
  if (!upd.ok) return fail(422, 'INVALID_OFFLINE_DURATION', upd.message);
  const prisma = getPrisma();
  await Promise.all(
    refs.map((r) =>
      prisma.providerPresence.upsert({
        where: { kind_providerId: { kind: r.kind, providerId: r.providerId } },
        create: { kind: r.kind, providerId: r.providerId, isOnline: upd.isOnline, offlineUntil: upd.offlineUntil, lastSeenAt: now },
        update: { isOnline: upd.isOnline, offlineUntil: upd.offlineUntil, lastSeenAt: now },
      }),
    ),
  );
  return getPresence(userId, now);
}

export async function setEmergencyEnabled(userId: string, enabled: boolean): Promise<FlowResult<PresenceView>> {
  const refs = (await activeRefs(userId)).filter((r) => r.kind === 'DOCTOR');
  if (refs.length === 0) return fail(409, 'NOT_DOCTOR', 'জরুরি সেবা শুধু অনুমোদিত ডাক্তার চালু করতে পারেন।');
  const prisma = getPrisma();
  await Promise.all(
    refs.map((r) =>
      prisma.providerPresence.upsert({
        where: { kind_providerId: { kind: r.kind, providerId: r.providerId } },
        create: { kind: r.kind, providerId: r.providerId, isOnline: false, emergencyEnabled: enabled },
        update: { emergencyEnabled: enabled },
      }),
    ),
  );
  return getPresence(userId);
}

/** App heartbeat. Also turns the toggle back ON when a timed pause has run out. */
export async function heartbeat(userId: string, now = new Date()): Promise<FlowResult<PresenceView>> {
  const refs = await activeRefs(userId);
  if (refs.length === 0) return fail(409, 'NOT_APPROVED', 'অনুমোদন পাওয়ার পর অনলাইন হতে পারবেন।');
  const prisma = getPrisma();
  for (const r of refs) {
    const row = await prisma.providerPresence.findUnique({ where: { kind_providerId: { kind: r.kind as ProviderKind, providerId: r.providerId } } });
    if (!row) continue;
    const timerDone = !row.isOnline && row.offlineUntil !== null && row.offlineUntil.getTime() <= now.getTime();
    await prisma.providerPresence.update({
      where: { id: row.id },
      data: { lastSeenAt: now, ...(timerDone ? { isOnline: true, offlineUntil: null } : {}) },
    });
  }
  return getPresence(userId, now);
}
