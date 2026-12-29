import type { ProviderKind, Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { partnerReadiness } from '../partner-auth/partner-readiness.service.js';
import { presenceState } from './presence.rules.js';
import { providerRefOf } from './provider.service.js';
import { fail, ok } from './result.js';
import { getPolicy } from './settings.service.js';

export async function getAdminPresence(kind: ProviderKind, providerId: string) {
  const ref = await providerRefOf(kind, providerId);
  if (!ref) return fail(404, 'NOT_FOUND', 'Provider not found.');
  const db = getPrisma();
  const [row, readiness, policy] = await Promise.all([
    db.providerPresence.findUnique({ where: { kind_providerId: { kind, providerId } } }),
    partnerReadiness(ref.userId),
    getPolicy(),
  ]);
  const role = readiness.find((r) => r.role === kind);
  const allowed = row?.adminOnlineAllowed ?? false;
  const state = presenceState(row, new Date(), policy.heartbeatStaleSec);
  return ok({
    adminOnlineAllowed: allowed,
    adminOnlineOverride: row?.adminOnlineOverride ?? false,
    instantPermission: row?.instantPermission ?? false,
    online: allowed && state.toggleOn,
    active: allowed && state.active,
    ready: ref.active && (role?.ready ?? false),
    missing: role?.missing ?? ['PROFILE'],
  });
}

export async function updateAdminPresence(
  kind: ProviderKind,
  providerId: string,
  input: { adminOnlineAllowed?: boolean; online?: boolean; instantPermission?: boolean },
  actor: { id: string; role: string },
) {
  const ref = await providerRefOf(kind, providerId);
  if (!ref) return fail(404, 'NOT_FOUND', 'Provider not found.');
  if (input.online === true && (ref.status === 'SUSPENDED' || ref.status === 'REJECTED' ||
    (ref.accountStatus && !['ACTIVE', 'PENDING_VERIFICATION'].includes(ref.accountStatus)))) {
    return fail(409, 'PROVIDER_BLOCKED', 'Suspended or rejected providers cannot be set online.');
  }
  if (input.online === true && input.adminOnlineAllowed === false) {
    return fail(422, 'INVALID_PRESENCE', 'Online requires administrator permission.');
  }
  const db = getPrisma();
  const result = await db.$transaction(async (tx) => {
    const key = { kind_providerId: { kind, providerId } };
    const now = new Date();
    const before = await tx.providerPresence.findUnique({ where: key });
    const allowed = input.online === true ? true : input.adminOnlineAllowed ?? before?.adminOnlineAllowed ?? false;
    const instant = input.instantPermission ?? before?.instantPermission ?? false;
    const goOffline = !allowed || input.online === false;
    const wasOnlineOpen = !!before?.isOnline && before.presenceSegmentOpenedAt !== null && before.presenceSegmentClosedAt === null;
    const data: Prisma.ProviderPresenceUpdateInput = {
      adminOnlineAllowed: allowed,
      instantPermission: instant,
      ...(goOffline ? { isOnline: false, adminOnlineOverride: false, offlineUntil: null,
        ...(wasOnlineOpen ? { presenceSegmentClosedAt: now } : {}) } : {}),
      ...(input.online === true
        ? { isOnline: true, adminOnlineOverride: true, offlineUntil: null, lastSeenAt: now,
            presenceSegmentOpenedAt: now, presenceSegmentClosedAt: null }
        : {}),
    };
    const after = await tx.providerPresence.upsert({
      where: key,
      create: {
        kind, providerId, adminOnlineAllowed: allowed, instantPermission: instant,
        isOnline: input.online === true, adminOnlineOverride: input.online === true,
        ...(input.online === true ? { presenceSegmentOpenedAt: now, presenceSegmentClosedAt: null } : {}),
      },
      update: data,
    });
    if (goOffline && wasOnlineOpen) {
      await tx.providerPresenceLog.create({
        data: { kind, providerId, onlineAt: before!.presenceSegmentOpenedAt!, offlineAt: now },
      });
    }
    await tx.adminAuditEvent.create({ data: {
      actorUserId: actor.id, actorRole: actor.role.slice(0, 24),
      action: input.instantPermission !== undefined ? 'PROVIDER_INSTANT_PERMISSION_UPDATE' : 'PROVIDER_PRESENCE_UPDATE',
      targetType: kind, targetId: providerId,
      beforeJson: { adminOnlineAllowed: before?.adminOnlineAllowed ?? false, online: before?.isOnline ?? false,
        adminOnlineOverride: before?.adminOnlineOverride ?? false, instantPermission: before?.instantPermission ?? false },
      afterJson: { adminOnlineAllowed: after.adminOnlineAllowed, online: after.isOnline,
        adminOnlineOverride: after.adminOnlineOverride, instantPermission: after.instantPermission },
    } });
    return true;
  }, { isolationLevel: 'Serializable' });
  if (!result) return fail(403, 'ADMIN_PERMISSION', 'Grant online permission first.');
  return getAdminPresence(kind, providerId);
}

/**
 * Instant/emergency availability is gated by `activeEmergencyRequestId`, a lock set when
 * a doctor accepts an instant consultation and released when that consultation is marked
 * complete (see service-care.ts completeInternal). If a consultation is ever abandoned
 * mid-way (app closed, crash, or any path that never reaches "complete"), the lock can
 * outlive the consultation and permanently block that doctor from showing as
 * instant-available again. This reconciles that on read: if the locked consultation is no
 * longer live (completed, cancelled, missing, or without an open call), the stale lock is
 * cleared so the doctor becomes available again without needing manual intervention.
 */
export async function reconcileStaleEmergencyLock<
  T extends { kind: ProviderKind; providerId: string; activeEmergencyRequestId: string | null },
>(presence: T | null): Promise<T | null> {
  if (!presence?.activeEmergencyRequestId?.startsWith('telemed:')) return presence;
  const consultationId = presence.activeEmergencyRequestId.slice('telemed:'.length);
  const db = getPrisma();
  const consultation = await db.telemedConsultation.findUnique({
    where: { id: consultationId },
    select: { status: true },
  });
  const openCall = await db.telemedVideoCall.findFirst({
    where: { consultationId, status: { in: ['RINGING', 'ACCEPTED', 'ACTIVE'] } },
    select: { id: true },
  });
  if (consultation?.status === 'IN_PROGRESS' && openCall) return presence;
  const released = await db.providerPresence.updateMany({
    where: {
      kind: presence.kind,
      providerId: presence.providerId,
      activeEmergencyRequestId: presence.activeEmergencyRequestId,
    },
    data: { activeEmergencyRequestId: null },
  });
  if (released.count === 0) return presence;
  return { ...presence, activeEmergencyRequestId: null };
}
