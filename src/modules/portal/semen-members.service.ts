/**
 * Company portal — who works in the organisation and what each of them may do.
 *
 * This file is the semen company's **binding** to the generic member service in `portal-access.service.ts`: the rules
 * (ceiling, type-forbidden permissions, last-admin guard, session revocation, audit) live there once, and everything
 * here only translates a `SemenScope` into the organisation id and maps the result into the shape the consent panel
 * already consumes. The same generic service backs `/portal/members/**` for every other organisation type, so a fix
 * to the access model cannot land on one product line and not the other.
 *
 * Access model, in the order it is applied:
 *   1. the super admin's `Organization.permissionCeiling` (an organisation can never exceed it),
 *   2. the member's preset, expanded to `orgRole + extraPermissions + deniedPermissions` when written,
 *   3. `effectivePermissions()`, which is the only thing the guard and the UI read.
 *
 * A preset is therefore a convenience, never an authority: changing the code of a preset cannot widen a member that
 * was written before, because the permissions themselves are stored on the member.
 */
import { z } from 'zod';

import { OrgMemberRole } from '../../generated/prisma/index.js';
import type { OrganizationType } from '../../generated/prisma/index.js';

import type { AdminActor, SvcFail, SvcOk } from './organization.service.js';
import {
  type AccessInviteRow,
  getOrgAccess,
  inviteOrgMember,
  resendOrgInvite,
  revokeOrgInvite,
  revokeOrgMemberSessions,
  sendOrgMemberPasswordResetLink,
  setOrgMemberActive,
  updateOrgMember,
} from './portal-access.service.js';
import { ORG_PRESETS, PORTAL_PERMISSIONS, isPreset, listPresets } from './portal-permissions.js';
import { semenFail, type SemenFail, type SemenScope } from './semen-scope.js';

export interface MembersOk<T> {
  ok: true;
  value: T;
}

const fail = semenFail;

const actorOf = (scope: SemenScope): AdminActor => ({ id: scope.actorUserId, role: scope.actorRole });

const permissionName = z.string().trim().refine((v) => (PORTAL_PERMISSIONS as readonly string[]).includes(v), {
  message: 'অজানা অনুমতি।',
});

export const inviteMemberBodySchema = z
  .object({
    email: z.string().trim().email(),
    preset: z.string().trim().min(1).max(32).optional(),
    orgRole: z.nativeEnum(OrgMemberRole).optional(),
    extraPermissions: z.array(permissionName).max(PORTAL_PERMISSIONS.length).optional(),
    deniedPermissions: z.array(permissionName).max(PORTAL_PERMISSIONS.length).optional(),
    internalNote: z.string().trim().max(200).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.preset) || Boolean(v.orgRole) || Boolean(v.extraPermissions), {
    message: 'ভূমিকা বা অনুমতি নির্বাচন করুন।',
  });

export const updateMemberBodySchema = z
  .object({
    preset: z.string().trim().min(1).max(32).optional(),
    orgRole: z.nativeEnum(OrgMemberRole).optional(),
    extraPermissions: z.array(permissionName).max(PORTAL_PERMISSIONS.length).optional(),
    deniedPermissions: z.array(permissionName).max(PORTAL_PERMISSIONS.length).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).some((k) => k !== 'reason'), { message: 'পরিবর্তন কিছু দিন।' });

export interface MemberView {
  memberId: string;
  userId: string;
  email: string;
  orgRole: OrgMemberRole;
  preset: string | null;
  presetLabelBn: string | null;
  presetLabelEn: string | null;
  extraPermissions: string[];
  deniedPermissions: string[];
  /** What the guard will actually allow, after the type rules and the ceiling. */
  effectivePermissions: string[];
  isActive: boolean;
  acceptedAt: string | null;
  lastLoginAt: string | null;
  invitedAt: string;
}

/** Presets and their permission sets, for the picker. Bengali-first labels, English secondary. */
export function presetCatalogue(): { key: string; labelBn: string; labelEn: string; permissions: readonly string[] }[] {
  return listPresets().map((p) => ({ ...p, permissions: ORG_PRESETS[p.key].permissions }));
}

export interface MembersView {
  members: MemberView[];
  /** Pending invitations, with the expiry and send count the owner needs to decide whether to resend or withdraw. */
  invites: AccessInviteRow[];
  maxMembers: number;
  activeCount: number;
  activeAdminCount: number;
  permissionCeiling: string[];
  presets: ReturnType<typeof presetCatalogue>;
  permissions: readonly string[];
  /** Permissions this organisation type may assign at all, and the ones it can never hold. */
  assignablePermissions: readonly string[];
  forbiddenPermissions: readonly string[];
  organizationType: OrganizationType;
}

export async function listMembers(scope: SemenScope): Promise<MembersOk<MembersView> | SemenFail> {
  const access = await getOrgAccess(scope.organizationId);
  if (!access.ok) return access;
  const v = access.value;
  return {
    ok: true,
    value: {
      members: v.members.map((m) => ({
        memberId: m.memberId,
        userId: m.userId,
        email: m.email,
        orgRole: m.orgRole,
        preset: m.preset,
        presetLabelBn: m.presetLabelBn,
        presetLabelEn: m.presetLabelEn,
        extraPermissions: m.extraPermissions,
        deniedPermissions: m.deniedPermissions,
        effectivePermissions: m.effectivePermissions,
        isActive: m.isActive,
        acceptedAt: m.acceptedAt,
        lastLoginAt: m.lastLoginAt,
        invitedAt: m.invitedAt,
      })),
      invites: v.invites,
      maxMembers: v.maxMembers,
      activeCount: v.activeCount,
      activeAdminCount: v.activeAdminCount,
      permissionCeiling: v.permissionCeiling,
      presets: presetCatalogue(),
      permissions: PORTAL_PERMISSIONS,
      assignablePermissions: v.assignablePermissions,
      forbiddenPermissions: v.forbiddenPermissions,
      organizationType: v.type,
    },
  };
}

export async function inviteMember(
  scope: SemenScope,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ inviteId: string }> | SvcFail> {
  const parsed = inviteMemberBodySchema.safeParse(input);
  if (!parsed.success) {
    return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ইমেইল ঠিকানাটি সঠিক নয়।');
  }
  if (parsed.data.preset && !isPreset(parsed.data.preset)) {
    return fail(422, 'UNKNOWN_PRESET', 'এই ভূমিকাটি পাওয়া যায়নি।');
  }
  return inviteOrgMember(actorOf(scope), scope.organizationId, parsed.data, request);
}

export async function updateMember(
  scope: SemenScope,
  memberId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ memberId: string }> | SvcFail> {
  const parsed = updateMemberBodySchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'তথ্য সঠিক নয়।');
  return updateOrgMember(actorOf(scope), scope.organizationId, memberId, parsed.data, request);
}

export async function setMemberActive(
  scope: SemenScope,
  memberId: string,
  active: boolean,
  reason: string | null,
  request?: Request,
): Promise<SvcOk<{ memberId: string; isActive: boolean }> | SvcFail> {
  return setOrgMemberActive(actorOf(scope), scope.organizationId, memberId, active, reason, request);
}

export async function revokeMemberSessions(
  scope: SemenScope,
  memberId: string,
  request?: Request,
): Promise<SvcOk<{ revoked: number }> | SvcFail> {
  return revokeOrgMemberSessions(actorOf(scope), scope.organizationId, memberId, null, request);
}

/** Mails a pending invitation again with a fresh token; the previous link stops working in the same write. */
export async function resendInviteAsOwner(
  scope: SemenScope,
  inviteId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ inviteId: string }> | SvcFail> {
  return resendOrgInvite(actorOf(scope), scope.organizationId, inviteId, input, request);
}

/** Withdraws a pending invitation so the link in the recipient's inbox stops working. */
export async function revokeInviteAsOwner(
  scope: SemenScope,
  inviteId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ inviteId: string }> | SvcFail> {
  return revokeOrgInvite(actorOf(scope), scope.organizationId, inviteId, input, request);
}

/** "Send password reset link" for one member, from the organisation's own member list. */
export async function sendResetLinkAsOwner(
  scope: SemenScope,
  memberId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ sent: boolean; email: string }> | SvcFail> {
  return sendOrgMemberPasswordResetLink(actorOf(scope), scope.organizationId, memberId, input, request);
}
