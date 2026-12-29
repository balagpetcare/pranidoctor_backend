/**
 * Super-admin access management for **every** external organisation type.
 *
 * The semen company tab used to be the only place with presets, per-member permissions and a ceiling. That made the
 * platform's access model depend on one product line, so this service is the type-agnostic version: it resolves the
 * organisation, asks `portal-permissions.ts` what that type may hold at all, and refuses anything the type can never
 * grant. The semen surface keeps its own read models, but the write path and the guards below are shared.
 *
 * Two invariants this file exists to enforce:
 *
 *  1. **An organisation always keeps an active ORG_ADMIN.** Deactivating, demoting or locking out the last one is
 *     refused. The check runs inside a transaction that first takes a per-organisation advisory lock, because two
 *     admins clicking "deactivate" on the two remaining owners at the same time would otherwise both see one admin
 *     left and both succeed.
 *  2. **Nothing is written outside the organisation named in the path.** Every lookup is `{ id, organizationId }`, so
 *     a foreign member id is a 404 rather than a silent cross-organisation edit.
 */
import { z } from 'zod';

import {
  OrgMemberRole,
  OrganizationStatus,
  OrganizationType,
  type Prisma,
} from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

import type { AdminActor, SvcFail, SvcOk } from './organization.service.js';
import { issueInvite, resendInvite, revokeInvite } from './organization.service.js';
import { recordAdminAudit } from './portal-audit.js';
import { requestPortalPasswordReset } from './portal-password-reset.service.js';
import {
  ORG_PRESETS,
  PORTAL_PERMISSIONS,
  applyPreset,
  assignableForType,
  effectivePermissions,
  forbiddenForType,
  isPreset,
  listPresets,
} from './portal-permissions.js';
import { revokePortalSessionsForOrganization, revokePortalSessionsForUser } from './portal-session.service.js';

const fail = (status: number, code: string, message: string): SvcFail => ({ ok: false, status, code, message });

const permissionName = z.string().trim().refine((v) => (PORTAL_PERMISSIONS as readonly string[]).includes(v), {
  message: 'অজানা অনুমতি।',
});

export interface AccessMemberRow {
  memberId: string;
  userId: string;
  email: string;
  orgRole: OrgMemberRole;
  preset: string | null;
  presetLabelBn: string | null;
  presetLabelEn: string | null;
  extraPermissions: string[];
  deniedPermissions: string[];
  /** What the guard will actually allow, after the type rules and the organisation ceiling. */
  effectivePermissions: string[];
  isActive: boolean;
  acceptedAt: string | null;
  lastLoginAt: string | null;
  invitedAt: string;
  /**
   * The live admin-assisted session for this member, if one is open (`portal-admin-control.service.ts`).
   *
   * Carried on the member row rather than fetched per member so the console can render the "end this session" control
   * from the one view it already loads, and cannot show a stale one after a refresh.
   */
  activeTakeover: AccessTakeoverRow | null;
}

export interface AccessTakeoverRow {
  grantId: string;
  adminEmail: string | null;
  reason: string;
  startedAt: string | null;
  expiresAt: string;
}

export interface AccessInviteRow {
  inviteId: string;
  email: string;
  orgRole: OrgMemberRole;
  preset: string | null;
  expiresAt: string;
  createdAt: string;
  sendCount: number;
  lastSentAt: string | null;
  expired: boolean;
}

export interface OrgAccessView {
  organizationId: string;
  nameBn: string;
  nameEn: string;
  type: OrganizationType;
  status: OrganizationStatus;
  maxMembers: number;
  activeCount: number;
  activeAdminCount: number;
  permissionCeiling: string[];
  presets: { key: string; labelBn: string; labelEn: string; permissions: readonly string[] }[];
  /** Permissions this type may assign at all (after the type rules), which is what the editor offers. */
  assignablePermissions: readonly string[];
  /** Permissions this type can never hold, shown greyed out with the reason. */
  forbiddenPermissions: readonly string[];
  members: AccessMemberRow[];
  invites: AccessInviteRow[];
}

/** The one place the "organisation must keep an admin" rule is stated. */
const LAST_ADMIN_MESSAGE = 'প্রতিষ্ঠানে অন্তত একজন সক্রিয় প্রতিষ্ঠান-অ্যাডমিন থাকতে হবে।';

class LastAdmin extends Error {}

function presetLabel(preset: string | null): { presetLabelBn: string | null; presetLabelEn: string | null } {
  if (!preset || !isPreset(preset)) return { presetLabelBn: null, presetLabelEn: null };
  return { presetLabelBn: ORG_PRESETS[preset].labelBn, presetLabelEn: ORG_PRESETS[preset].labelEn };
}

function effectiveFor(
  orgType: OrganizationType,
  ceiling: readonly string[],
  orgRole: OrgMemberRole,
  extraPermissions: readonly string[],
  deniedPermissions: readonly string[],
): string[] {
  return effectivePermissions({ orgType, orgRole, extraPermissions, deniedPermissions, ceiling });
}

/**
 * Serialises member writes for one organisation.
 *
 * A row lock is not enough here: the invariant spans several rows ("at least one active admin remains"), so the
 * decision has to be made while no other writer can change the set of admins. An advisory lock keyed on the
 * organisation id is the cheapest way to get that without locking the whole table.
 */
async function inOrgLock<T>(organizationId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const escaped = organizationId.replace(/'/g, "''");
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('${escaped}'))`);
    return fn(tx);
  });
}

async function assertAnAdminRemains(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
  const remaining = await tx.organizationMember.count({
    where: { organizationId, isActive: true, orgRole: OrgMemberRole.ORG_ADMIN },
  });
  if (remaining === 0) throw new LastAdmin(LAST_ADMIN_MESSAGE);
}

/** Runs a member write under the organisation lock and turns the invariant violation into a 409. */
async function guardedMemberWrite<T>(
  organizationId: string,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<SvcOk<T> | SvcFail> {
  try {
    const value = await inOrgLock(organizationId, async (tx) => {
      const result = await write(tx);
      await assertAnAdminRemains(tx, organizationId);
      return result;
    });
    return { ok: true, value };
  } catch (e) {
    if (e instanceof LastAdmin) return fail(409, 'LAST_ADMIN', LAST_ADMIN_MESSAGE);
    throw e;
  }
}

export const ceilingBodySchema = z
  .object({
    permissionCeiling: z.array(permissionName).max(PORTAL_PERMISSIONS.length),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

/**
 * Moves the organisation's permission ceiling.
 *
 * This is the one write that can change what every member of an organisation may do at once, so it takes a reason,
 * refuses permissions the type can never hold, and ends every affected session — a member whose permissions just
 * shrank must not keep acting on the old set until their token expires.
 */
export async function setOrgPermissionCeiling(
  actor: AdminActor,
  organizationId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ organizationId: string; permissionCeiling: string[]; sessionsRevoked: number }> | SvcFail> {
  const parsed = ceilingBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ইনপুট ঠিক নেই।');
  const prisma = getPrisma();
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, type: true, permissionCeiling: true },
  });
  if (!org) return fail(404, 'NOT_FOUND', 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।');
  const forbidden = new Set<string>(forbiddenForType(org.type));
  const bad = parsed.data.permissionCeiling.filter((p) => forbidden.has(p));
  if (bad.length > 0) {
    return fail(422, 'TYPE_FORBIDDEN', `এই প্রতিষ্ঠান ধরনে এই অনুমতিগুলো দেওয়া যায় না: ${bad.join(', ')}`);
  }
  const next = [...new Set(parsed.data.permissionCeiling)];
  await prisma.organization.update({
    where: { id: org.id },
    data: { permissionCeiling: next },
  });
  const sessionsRevoked = await revokePortalSessionsForOrganization(org.id, 'permission_ceiling_changed');
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'PERMISSION_CEILING_UPDATE',
    targetType: 'Organization',
    targetId: org.id,
    organizationId: org.id,
    reason: parsed.data.reason,
    before: { permissionCeiling: org.permissionCeiling },
    after: { permissionCeiling: next, sessionsRevoked },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { organizationId: org.id, permissionCeiling: next, sessionsRevoked } };
}

export async function getOrgAccess(organizationId: string): Promise<SvcOk<OrgAccessView> | SvcFail> {
  const prisma = getPrisma();
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      nameBn: true,
      nameEn: true,
      type: true,
      status: true,
      maxMembers: true,
      permissionCeiling: true,
    },
  });
  if (!org) return fail(404, 'NOT_FOUND', 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।');

  const [members, invites, liveTakeovers] = await Promise.all([
    prisma.organizationMember.findMany({
      where: { organizationId },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        userId: true,
        orgRole: true,
        preset: true,
        extraPermissions: true,
        deniedPermissions: true,
        isActive: true,
        acceptedAt: true,
        invitedAt: true,
        lastLoginAt: true,
        user: { select: { email: true } },
      },
    }),
    prisma.organizationInvite.findMany({
      where: { organizationId, usedAt: null, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        email: true,
        orgRole: true,
        preset: true,
        expiresAt: true,
        createdAt: true,
        sendCount: true,
        lastSentAt: true,
      },
    }),
    // Open, unexpired grants only. A grant whose code was never redeemed is `endedAt = null` but `expiresAt` has
    // passed, so the time bound is part of the filter, not a check afterwards.
    prisma.portalAccessTakeoverGrant.findMany({
      where: { organizationId, endedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, memberId: true, adminUserId: true, reason: true, startedAt: true, createdAt: true, expiresAt: true },
    }),
  ]);

  const adminEmails = new Map<string, string | null>();
  for (const adminUserId of new Set(liveTakeovers.map((t) => t.adminUserId))) {
    const admin = await prisma.user.findUnique({ where: { id: adminUserId }, select: { email: true } });
    adminEmails.set(adminUserId, admin?.email ?? null);
  }
  const takeoverByMember = new Map<string, AccessTakeoverRow>(
    liveTakeovers.map((t) => [
      t.memberId,
      {
        grantId: t.id,
        adminEmail: adminEmails.get(t.adminUserId) ?? null,
        reason: t.reason,
        startedAt: t.startedAt?.toISOString() ?? null,
        expiresAt: t.expiresAt.toISOString(),
      },
    ]),
  );

  const now = Date.now();
  return {
    ok: true,
    value: {
      organizationId: org.id,
      nameBn: org.nameBn,
      nameEn: org.nameEn,
      type: org.type,
      status: org.status,
      maxMembers: org.maxMembers,
      activeCount: members.filter((m) => m.isActive).length,
      activeAdminCount: members.filter((m) => m.isActive && m.orgRole === OrgMemberRole.ORG_ADMIN).length,
      permissionCeiling: org.permissionCeiling,
      presets: listPresets().map((p) => ({ ...p, permissions: ORG_PRESETS[p.key].permissions })),
      assignablePermissions: assignableForType(org.type),
      forbiddenPermissions: forbiddenForType(org.type),
      members: members.map((m) => ({
        memberId: m.id,
        userId: m.userId,
        email: m.user.email ?? '',
        orgRole: m.orgRole,
        preset: m.preset,
        ...presetLabel(m.preset),
        extraPermissions: m.extraPermissions,
        deniedPermissions: m.deniedPermissions,
        effectivePermissions: effectiveFor(
          org.type,
          org.permissionCeiling,
          m.orgRole,
          m.extraPermissions,
          m.deniedPermissions,
        ),
        isActive: m.isActive,
        acceptedAt: m.acceptedAt?.toISOString() ?? null,
        lastLoginAt: m.lastLoginAt?.toISOString() ?? null,
        invitedAt: m.invitedAt.toISOString(),
        activeTakeover: takeoverByMember.get(m.id) ?? null,
      })),
      invites: invites.map((i) => ({
        inviteId: i.id,
        email: i.email,
        orgRole: i.orgRole,
        preset: i.preset,
        expiresAt: i.expiresAt.toISOString(),
        createdAt: i.createdAt.toISOString(),
        sendCount: i.sendCount,
        lastSentAt: i.lastSentAt?.toISOString() ?? null,
        expired: i.expiresAt.getTime() <= now,
      })),
    },
  };
}

export const inviteBodySchema = z
  .object({
    email: z.string().trim().email(),
    orgRole: z.nativeEnum(OrgMemberRole).default(OrgMemberRole.ORG_VIEWER),
    /** Only meaningful for a semen company; other types are invited with a role and explicit permissions. */
    preset: z.string().trim().max(32).optional(),
    extraPermissions: z.array(permissionName).max(PORTAL_PERMISSIONS.length).optional(),
    deniedPermissions: z.array(permissionName).max(PORTAL_PERMISSIONS.length).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

/**
 * A type may never be given a permission it can never hold, and neither may a member exceed the ceiling. Both are
 * checked before the invite row is written so an accepted invitation cannot land on impossible access.
 */
function refuseImpossible(
  orgType: OrganizationType,
  ceiling: readonly string[],
  wanted: readonly string[],
): SvcFail | null {
  const forbidden = new Set<string>(forbiddenForType(orgType));
  const disallowed = wanted.filter((p) => forbidden.has(p));
  if (disallowed.length > 0) {
    return fail(422, 'TYPE_FORBIDDEN', `এই প্রতিষ্ঠান ধরনে এই অনুমতিগুলো দেওয়া যায় না: ${disallowed.join(', ')}`);
  }
  if (ceiling.length > 0) {
    const allowed = new Set<string>(ceiling);
    const aboveCeiling = wanted.filter((p) => !allowed.has(p));
    if (aboveCeiling.length > 0) {
      return fail(422, 'CEILING_EXCEEDED', `প্রতিষ্ঠানের সীমার বাইরে: ${aboveCeiling.join(', ')}`);
    }
  }
  return null;
}

function reasonFrom(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const raw = (input as { reason?: unknown }).reason;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim().slice(0, 300) : null;
}

export type MemberAccessDraft = {
  orgRole?: OrgMemberRole;
  preset?: string;
  extraPermissions?: readonly string[];
  deniedPermissions?: readonly string[];
};

export type ResolvedMemberAccess = {
  orgRole: OrgMemberRole;
  preset: string | null;
  extraPermissions: string[];
  deniedPermissions: string[];
};

/**
 * Preset expansion plus the two refusals (a permission the type can never hold, a permission above the ceiling).
 *
 * This is the one place that rule is written. An emailed invitation and an admin-created account must agree on what
 * access a preset actually grants, so both go through here rather than each expanding presets for itself.
 */
export function resolveMemberAccess(
  orgType: OrganizationType,
  ceiling: readonly string[],
  draft: MemberAccessDraft,
): SvcOk<ResolvedMemberAccess> | SvcFail {
  let orgRole = draft.orgRole ?? OrgMemberRole.ORG_VIEWER;
  let extra = draft.extraPermissions ? [...draft.extraPermissions] : [];
  let denied = draft.deniedPermissions ? [...draft.deniedPermissions] : [];
  let preset: string | null = null;
  if (draft.preset) {
    if (!isPreset(draft.preset)) return fail(422, 'UNKNOWN_PRESET', 'এই ভূমিকাটি পাওয়া যায়নি।');
    if (orgType !== OrganizationType.SEMEN_COMPANY && draft.preset !== 'OWNER') {
      return fail(422, 'PRESET_NOT_APPLICABLE', 'এই প্রতিষ্ঠান ধরনে প্রিসেট নেই; ভূমিকা ও অনুমতি দিয়ে দিন।');
    }
    const expanded = applyPreset(draft.preset);
    preset = expanded.preset;
    orgRole = expanded.orgRole;
    extra = [...expanded.extraPermissions];
    denied = [...expanded.deniedPermissions];
  }
  const blocked = refuseImpossible(orgType, ceiling, [...new Set([...extra, ...denied])]);
  if (blocked) {
    // A denial the preset itself implies is the preset being wrong for the type, not the caller exceeding a limit.
    return blocked.code === 'TYPE_FORBIDDEN' && preset
      ? fail(422, 'PRESET_NOT_APPLICABLE', 'এই ভূমিকাটি এই প্রতিষ্ঠান ধরনে ব্যবহার করা যায় না।')
      : blocked;
  }
  return { ok: true, value: { orgRole, preset, extraPermissions: extra, deniedPermissions: denied } };
}

export async function inviteOrgMember(
  actor: AdminActor,
  organizationId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ inviteId: string }> | SvcFail> {
  const parsed = inviteBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ইনপুট ঠিক নেই।');
  const prisma = getPrisma();
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, type: true, permissionCeiling: true },
  });
  if (!org) return fail(404, 'NOT_FOUND', 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।');

  const access = resolveMemberAccess(org.type, org.permissionCeiling, {
    orgRole: parsed.data.orgRole,
    ...(parsed.data.preset !== undefined ? { preset: parsed.data.preset } : {}),
    ...(parsed.data.extraPermissions !== undefined ? { extraPermissions: parsed.data.extraPermissions } : {}),
    ...(parsed.data.deniedPermissions !== undefined ? { deniedPermissions: parsed.data.deniedPermissions } : {}),
  });
  if (!access.ok) return access;
  const { orgRole, preset, extraPermissions: extra, deniedPermissions: denied } = access.value;

  const created = await issueInvite(
    organizationId,
    actor,
    { email: parsed.data.email, orgRole, preset, extraPermissions: extra, deniedPermissions: denied },
    request,
  );
  if (!created.ok) return created;
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'ORG_INVITE',
    targetType: 'OrganizationInvite',
    targetId: created.value.inviteId,
    organizationId,
    reason: parsed.data.reason ?? null,
    after: { email: parsed.data.email.toLowerCase(), orgRole, preset },
    ...(request ? { request } : {}),
  });
  return created;
}

export async function resendOrgInvite(
  actor: AdminActor,
  organizationId: string,
  inviteId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ inviteId: string }> | SvcFail> {
  const reason = reasonFrom(input);
  const r = await resendInvite(actor, inviteId, { organizationId, reason }, request);
  return r.ok ? { ok: true, value: { inviteId: r.value.inviteId } } : r;
}

export async function revokeOrgInvite(
  actor: AdminActor,
  organizationId: string,
  inviteId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ inviteId: string }> | SvcFail> {
  const reason = reasonFrom(input);
  const r = await revokeInvite(actor, inviteId, reason, { organizationId }, request);
  return r.ok ? { ok: true, value: { inviteId: r.value.inviteId } } : r;
}

export const updateMemberBodySchema = z
  .object({
    orgRole: z.nativeEnum(OrgMemberRole).optional(),
    preset: z.string().trim().max(32).optional(),
    extraPermissions: z.array(permissionName).max(PORTAL_PERMISSIONS.length).optional(),
    deniedPermissions: z.array(permissionName).max(PORTAL_PERMISSIONS.length).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).some((k) => k !== 'reason'), { message: 'কোনো একটি পরিবর্তন দিন।' });

/** One member of this organisation, or null. A foreign member id is answered as 404 by every caller. */
async function ownMemberOf(organizationId: string, memberId: string) {
  return getPrisma().organizationMember.findFirst({
    where: { id: memberId, organizationId },
    select: {
      id: true,
      userId: true,
      orgRole: true,
      preset: true,
      extraPermissions: true,
      deniedPermissions: true,
      isActive: true,
      user: { select: { email: true } },
    },
  });
}

export async function updateOrgMember(
  actor: AdminActor,
  organizationId: string,
  memberId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ memberId: string }> | SvcFail> {
  const parsed = updateMemberBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ইনপুট ঠিক নেই।');
  const member = await ownMemberOf(organizationId, memberId);
  if (!member) return fail(404, 'NOT_FOUND', 'সদস্য খুঁজে পাওয়া যায়নি।');
  const org = await getPrisma().organization.findUnique({
    where: { id: organizationId },
    select: { type: true, permissionCeiling: true },
  });
  if (!org) return fail(404, 'NOT_FOUND', 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।');

  let orgRole = member.orgRole;
  let extra = [...member.extraPermissions];
  let denied = [...member.deniedPermissions];
  let preset = member.preset;

  if (parsed.data.preset !== undefined) {
    if (parsed.data.preset === '') {
      preset = null;
    } else {
      if (!isPreset(parsed.data.preset)) return fail(422, 'UNKNOWN_PRESET', 'এই ভূমিকাটি পাওয়া যায়নি।');
      if (org.type !== OrganizationType.SEMEN_COMPANY && parsed.data.preset !== 'OWNER') {
        return fail(422, 'PRESET_NOT_APPLICABLE', 'এই প্রতিষ্ঠান ধরনে প্রিসেট নেই; ভূমিকা ও অনুমতি দিয়ে দিন।');
      }
      const expanded = applyPreset(parsed.data.preset);
      preset = expanded.preset;
      orgRole = expanded.orgRole;
      extra = [...expanded.extraPermissions];
      denied = [...expanded.deniedPermissions];
    }
  }
  if (parsed.data.orgRole !== undefined) orgRole = parsed.data.orgRole;
  if (parsed.data.extraPermissions !== undefined) extra = [...parsed.data.extraPermissions];
  if (parsed.data.deniedPermissions !== undefined) denied = [...parsed.data.deniedPermissions];

  const blocked = refuseImpossible(org.type, org.permissionCeiling, [...new Set([...extra, ...denied])]);
  if (blocked) return blocked;

  const demoting = member.isActive && member.orgRole === OrgMemberRole.ORG_ADMIN && orgRole !== OrgMemberRole.ORG_ADMIN;
  const write = await guardedMemberWrite(organizationId, async (tx) => {
    await tx.organizationMember.update({
      where: { id: member.id },
      data: { orgRole, preset, extraPermissions: extra, deniedPermissions: denied },
    });
  });
  if (!write.ok) return write;

  // A permission change must take effect on the next request, not at the member's next sign-in.
  await revokePortalSessionsForUser(member.userId, demoting ? 'member_demoted' : 'member_permissions_changed', {
    organizationId,
  });
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: demoting ? 'MEMBER_DEMOTE' : 'MEMBER_UPDATE',
    targetType: 'OrganizationMember',
    targetId: member.id,
    organizationId,
    reason: parsed.data.reason ?? null,
    before: {
      orgRole: member.orgRole,
      preset: member.preset,
      extraPermissions: member.extraPermissions,
      deniedPermissions: member.deniedPermissions,
      isActive: member.isActive,
    },
    after: { orgRole, preset, extraPermissions: extra, deniedPermissions: denied },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { memberId: member.id } };
}

export async function setOrgMemberActive(
  actor: AdminActor,
  organizationId: string,
  memberId: string,
  active: boolean,
  reason: string | null,
  request?: Request,
): Promise<SvcOk<{ memberId: string; isActive: boolean }> | SvcFail> {
  const member = await ownMemberOf(organizationId, memberId);
  if (!member) return fail(404, 'NOT_FOUND', 'সদস্য খুঁজে পাওয়া যায়নি।');
  // An organisation owner cannot switch their own account off: the last-admin rule would refuse it anyway when they
  // are the only admin, and when they are not, losing access by accident is still not something to allow silently.
  if (!active && member.userId === actor.id) {
    return fail(409, 'SELF_EDIT', 'নিজের অ্যাকাউন্ট বন্ধ করা যাবে না।');
  }
  if (member.isActive === active) return { ok: true, value: { memberId: member.id, isActive: active } };

  if (active) {
    const org = await getPrisma().organization.findUnique({
      where: { id: organizationId },
      select: { maxMembers: true },
    });
    if (!org) return fail(404, 'NOT_FOUND', 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।');
    const activeCount = await getPrisma().organizationMember.count({ where: { organizationId, isActive: true } });
    if (activeCount >= org.maxMembers) {
      return fail(409, 'MEMBER_LIMIT', `সদস্য সীমা (${org.maxMembers}) পূর্ণ হয়েছে।`);
    }
    await getPrisma().organizationMember.update({ where: { id: member.id }, data: { isActive: true } });
  } else {
    // Deactivation is the dangerous direction (it can strand an organisation), so only it needs the lock.
    const write = await guardedMemberWrite(organizationId, async (tx) => {
      await tx.organizationMember.update({ where: { id: member.id }, data: { isActive: false } });
    });
    if (!write.ok) return write;
    await revokePortalSessionsForUser(member.userId, 'member_deactivated', { organizationId });
  }

  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: active ? 'MEMBER_ACTIVATE' : 'MEMBER_DEACTIVATE',
    targetType: 'OrganizationMember',
    targetId: member.id,
    organizationId,
    reason,
    before: { isActive: member.isActive, orgRole: member.orgRole, email: member.user.email },
    after: { isActive: active },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { memberId: member.id, isActive: active } };
}

export async function revokeOrgMemberSessions(
  actor: AdminActor,
  organizationId: string,
  memberId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ revoked: number }> | SvcFail> {
  const member = await ownMemberOf(organizationId, memberId);
  if (!member) return fail(404, 'NOT_FOUND', 'সদস্য খুঁজে পাওয়া যায়নি।');
  const reason = reasonFrom(input) ?? 'admin_forced_logout';
  const revoked = await revokePortalSessionsForUser(member.userId, reason, { organizationId });
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'PORTAL_SESSIONS_REVOKE',
    targetType: 'OrganizationMember',
    targetId: member.id,
    organizationId,
    reason,
    after: { revoked, email: member.user.email },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { revoked } };
}

/**
 * "Send password reset link" from the admin panel.
 *
 * It deliberately goes through the same service the public form uses, so the token rules cannot drift: a hashed
 * single-use link that expires in 30 minutes. An inactive member is refused outright — a reset link for somebody the
 * organisation has switched off would be a way back in that the deactivation was meant to close.
 */
export async function sendOrgMemberPasswordResetLink(
  actor: AdminActor,
  organizationId: string,
  memberId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ sent: boolean; email: string }> | SvcFail> {
  const member = await ownMemberOf(organizationId, memberId);
  if (!member) return fail(404, 'NOT_FOUND', 'সদস্য খুঁজে পাওয়া যায়নি।');
  if (!member.isActive) return fail(409, 'MEMBER_INACTIVE', 'নিষ্ক্রিয় সদস্যকে রিসেট লিংক পাঠানো যায় না।');
  const email = member.user.email;
  if (!email) return fail(422, 'EMAIL_UNAVAILABLE', 'এই সদস্যের ইমেইল ঠিকানা নেই।');

  const sent = await requestPortalPasswordReset({ email }, request);
  if (!sent.ok) return sent;
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'PASSWORD_RESET_FORCE',
    targetType: 'User',
    targetId: member.userId,
    organizationId,
    reason: reasonFrom(input),
    after: { email },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { sent: true, email } };
}
