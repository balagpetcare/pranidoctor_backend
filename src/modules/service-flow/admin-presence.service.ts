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
    online: allowed && state.toggleOn,
    active: allowed && state.active,
    ready: ref.active && (role?.ready ?? false),
    missing: role?.missing ?? ['PROFILE'],
  });
}

export async function updateAdminPresence(
  kind: ProviderKind,
  providerId: string,
  input: { adminOnlineAllowed?: boolean; online?: boolean },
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
    const before = await tx.providerPresence.findUnique({ where: key });
    const allowed = input.online === true ? true : input.adminOnlineAllowed ?? before?.adminOnlineAllowed ?? false;
    const data: Prisma.ProviderPresenceUpdateInput = {
      adminOnlineAllowed: allowed,
      ...(!allowed || input.online === false ? { isOnline: false, adminOnlineOverride: false, offlineUntil: null } : {}),
      ...(input.online === true ? { isOnline: true, adminOnlineOverride: true, offlineUntil: null, lastSeenAt: new Date() } : {}),
    };
    const after = await tx.providerPresence.upsert({
      where: key,
      create: { kind, providerId, adminOnlineAllowed: allowed, isOnline: input.online === true, adminOnlineOverride: input.online === true },
      update: data,
    });
    await tx.adminAuditEvent.create({ data: {
      actorUserId: actor.id, actorRole: actor.role.slice(0, 24),
      action: 'PROVIDER_PRESENCE_UPDATE', targetType: kind, targetId: providerId,
      beforeJson: { adminOnlineAllowed: before?.adminOnlineAllowed ?? false, online: before?.isOnline ?? false, adminOnlineOverride: before?.adminOnlineOverride ?? false },
      afterJson: { adminOnlineAllowed: after.adminOnlineAllowed, online: after.isOnline, adminOnlineOverride: after.adminOnlineOverride },
    } });
    return true;
  }, { isolationLevel: 'Serializable' });
  if (!result) return fail(403, 'ADMIN_PERMISSION', 'Grant online permission first.');
  return getAdminPresence(kind, providerId);
}
