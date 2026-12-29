import { createHash, randomBytes } from 'node:crypto';

import bcrypt from 'bcryptjs';
import { z } from 'zod';

import {
  OrganizationStatus,
  OrganizationType,
  OrgMemberRole,
  UserRole,
  UserStatus,
} from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { sendPartnerMail } from '../partner-auth/partner-mailer.js';

import { DATASETS } from './grants.service.js';
import { recordAdminAudit } from './portal-audit.js';
import { revokePortalSessionsForOrganization, revokePortalSessionsForUser } from './portal-session.service.js';

export type AdminActor = { id: string; role: string };
export type SvcFail = { ok: false; status: number; code: string; message: string };
export type SvcOk<T> = { ok: true; value: T };
const fail = (status: number, code: string, message: string): SvcFail => ({ ok: false, status, code, message });

export const createOrgSchema = z.object({
  type: z.nativeEnum(OrganizationType),
  nameBn: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  shortName: z.string().trim().max(60).optional(),
  registrationNo: z.string().trim().max(80).optional(),
  contactEmail: z.string().trim().email().optional(),
  contactPhone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(400).optional(),
  vetCompanyId: z.string().trim().optional(),
  catalogCompanyId: z.string().trim().optional(),
  semenProviderId: z.string().trim().optional(),
  maxMembers: z.number().int().min(1).max(50).default(5),
});

export const inviteSchema = z.object({
  email: z.string().trim().email(),
  orgRole: z.nativeEnum(OrgMemberRole),
});

export const grantSchema = z
  .object({
    dataset: z.enum(DATASETS),
    level: z.enum(['AGGREGATE', 'DEIDENTIFIED', 'IDENTIFIED']),
    legalBasis: z.string().trim().min(5).max(1000),
    caseRef: z.string().trim().max(64).optional(),
    validUntil: z.coerce.date().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.level === 'IDENTIFIED') {
      if (!v.caseRef) ctx.addIssue({ code: 'custom', path: ['caseRef'], message: 'caseRef required for IDENTIFIED' });
      if (!v.validUntil) ctx.addIssue({ code: 'custom', path: ['validUntil'], message: 'validUntil required for IDENTIFIED' });
      else if (v.validUntil.getTime() - Date.now() > 90 * 24 * 3600 * 1000)
        ctx.addIssue({ code: 'custom', path: ['validUntil'], message: 'IDENTIFIED grants last at most 90 days' });
    }
  });

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export async function createOrganization(actor: AdminActor, input: unknown, request?: Request): Promise<SvcOk<{ id: string }> | SvcFail> {
  const p = createOrgSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', p.error.issues[0]?.message ?? 'Invalid input');
  const d = p.data;
  if (d.type === 'MEDICINE_COMPANY' && !d.catalogCompanyId) return fail(422, 'LINK_REQUIRED', 'Medicine company must link a catalogue company');
  if (d.type === 'SEMEN_COMPANY' && !d.semenProviderId) return fail(422, 'LINK_REQUIRED', 'Semen company must link a SemenProvider');
  const prisma = getPrisma();
  try {
    const org = await prisma.organization.create({
      data: {
        type: d.type,
        status: OrganizationStatus.PENDING,
        nameBn: d.nameBn,
        nameEn: d.nameEn,
        shortName: d.shortName ?? null,
        registrationNo: d.registrationNo ?? null,
        contactEmail: d.contactEmail ?? null,
        contactPhone: d.contactPhone ?? null,
        address: d.address ?? null,
        vetCompanyId: d.vetCompanyId ?? null,
        catalogCompanyId: d.catalogCompanyId ?? null,
        semenProviderId: d.semenProviderId ?? null,
        maxMembers: d.maxMembers,
      },
    });
    await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: 'ORG_CREATE', targetType: 'Organization', targetId: org.id, organizationId: org.id, after: { type: d.type, nameEn: d.nameEn }, ...(request ? { request } : {}) });
    return { ok: true, value: { id: org.id } };
  } catch (e) {
    if (typeof e === 'object' && e && 'code' in e && (e as { code?: string }).code === 'P2002') return fail(409, 'ALREADY_LINKED', 'That company is already linked to an organisation');
    throw e;
  }
}

export async function setOrganizationStatus(
  actor: AdminActor,
  orgId: string,
  status: OrganizationStatus,
  reason: string | null,
  request?: Request,
): Promise<SvcOk<{ status: OrganizationStatus }> | SvcFail> {
  const prisma = getPrisma();
  const org = await prisma.organization.findUnique({ where: { id: orgId } });
  if (!org) return fail(404, 'NOT_FOUND', 'Organisation not found');
  if (status === OrganizationStatus.SUSPENDED && !reason) return fail(422, 'REASON_REQUIRED', 'Reason required to suspend');
  const now = new Date();
  await prisma.organization.update({
    where: { id: orgId },
    data: {
      status,
      ...(status === OrganizationStatus.ACTIVE ? { verifiedAt: org.verifiedAt ?? now, verifiedById: org.verifiedById ?? actor.id, suspendedAt: null, suspendReason: null } : {}),
      ...(status === OrganizationStatus.SUSPENDED ? { suspendedAt: now, suspendReason: reason } : {}),
    },
  });
  // A suspended (or otherwise not-active) organisation loses every live portal session immediately.
  const revoked = status === OrganizationStatus.ACTIVE ? 0 : await revokePortalSessionsForOrganization(orgId, `organization_${status.toLowerCase()}`);
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: `ORG_${status}`, targetType: 'Organization', targetId: orgId, organizationId: orgId, reason, before: { status: org.status }, after: { status, sessionsRevoked: revoked }, ...(request ? { request } : {}) });
  return { ok: true, value: { status } };
}

/** Admin invites a user into an organisation. The invite token is mailed; accepting sets a password. */
export async function inviteMember(actor: AdminActor, orgId: string, input: unknown, request?: Request): Promise<SvcOk<{ inviteId: string }> | SvcFail> {
  const p = inviteSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', p.error.issues[0]?.message ?? 'Invalid input');
  return issueInvite(orgId, actor, { email: p.data.email, orgRole: p.data.orgRole }, request);
}

export type IssueInviteInput = {
  email: string;
  orgRole: OrgMemberRole;
  /** Named permission preset; expanded by `applyPreset()` before the member row is written on acceptance. */
  preset?: string | null;
  extraPermissions?: readonly string[];
  deniedPermissions?: readonly string[];
};

/**
 * The one place the invite mail is written, so a resend reads exactly like the original and an operator changing the
 * wording does not have to find two copies of it.
 */
async function sendInviteMail(to: string, orgNameEn: string, token: string): Promise<boolean> {
  const base = process.env.PORTAL_BASE_URL?.trim() || 'http://localhost:3000';
  const link = `${base.replace(/\/$/, '')}/portal/accept-invite?token=${token}`;
  const mail = await sendPartnerMail({
    to,
    subject: `Prani Doctor Portal — invitation (${orgNameEn})`,
    text: `You have been invited to ${orgNameEn} on the Prani Doctor Portal. Accept within 72 hours: ${link}`,
    html: `<p>You have been invited to <b>${orgNameEn}</b> on the Prani Doctor Portal.</p><p><a href="${link}">Accept the invitation</a> (valid 72 hours).</p>`,
  });
  return mail.ok;
}

/**
 * Shared invite path for the admin console and the company portal. The member row is created when the invite is
 * accepted, carrying the access the inviter chose; `OrganizationInvite` stores it so acceptance does not have to
 * guess. The invited address never learns more than the organisation name.
 */
export async function issueInvite(
  orgId: string,
  actor: AdminActor,
  input: IssueInviteInput,
  request?: Request,
): Promise<SvcOk<{ inviteId: string }> | SvcFail> {
  const prisma = getPrisma();
  const org = await prisma.organization.findUnique({ where: { id: orgId }, include: { _count: { select: { members: { where: { isActive: true } } } } } });
  if (!org) return fail(404, 'NOT_FOUND', 'Organisation not found');
  if (org._count.members >= org.maxMembers) return fail(409, 'MEMBER_LIMIT', `সদস্য সীমা (${org.maxMembers}) পূর্ণ হয়েছে।`);
  const email = input.email.toLowerCase();
  const alreadyMember = await prisma.organizationMember.findFirst({
    where: { organizationId: orgId, user: { email: { equals: email, mode: 'insensitive' } } },
    select: { id: true },
  });
  if (alreadyMember) return fail(409, 'ALREADY_MEMBER', 'এই ইমেইল ইতিমধ্যে প্রতিষ্ঠানের সদস্য।');
  const token = randomBytes(24).toString('base64url');
  const invite = await prisma.organizationInvite.create({
    data: {
      organizationId: orgId,
      email,
      orgRole: input.orgRole,
      tokenHash: sha(token),
      expiresAt: new Date(Date.now() + 72 * 3600 * 1000),
      invitedById: actor.id,
      sendCount: 1,
      lastSentAt: new Date(),
      ...(input.preset ? { preset: input.preset } : {}),
      ...(input.extraPermissions ? { extraPermissions: [...input.extraPermissions] } : {}),
      ...(input.deniedPermissions ? { deniedPermissions: [...input.deniedPermissions] } : {}),
    },
  });
  await sendInviteMail(email, org.nameEn, token);
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: 'ORG_INVITE', targetType: 'OrganizationInvite', targetId: invite.id, organizationId: orgId, after: { email: invite.email, orgRole: invite.orgRole, preset: input.preset ?? null }, ...(request ? { request } : {}) });
  return { ok: true, value: { inviteId: invite.id } };
}

/**
 * Mails the invitation again with a fresh token.
 *
 * The old token is withdrawn in the same write that creates the new one, so "resend" never means two working links.
 * An *expired* invitation is resendable on purpose — that is the common reason to press the button — while an
 * accepted or withdrawn one is not.
 */
export async function resendInvite(
  actor: AdminActor,
  inviteId: string,
  opts: { organizationId?: string; reason?: string | null } = {},
  request?: Request,
): Promise<SvcOk<{ inviteId: string; supersededInviteId: string }> | SvcFail> {
  const prisma = getPrisma();
  const inv = await prisma.organizationInvite.findFirst({
    where: { id: inviteId, ...(opts.organizationId ? { organizationId: opts.organizationId } : {}) },
    include: { organization: { select: { id: true, nameEn: true, maxMembers: true, status: true } } },
  });
  if (!inv) return fail(404, 'NOT_FOUND', 'আমন্ত্রণটি খুঁজে পাওয়া যায়নি।');
  if (inv.usedAt) return fail(409, 'INVITE_ACCEPTED', 'এই আমন্ত্রণটি ইতিমধ্যে গ্রহণ করা হয়েছে।');
  if (inv.revokedAt) return fail(409, 'INVITE_REVOKED', 'এই আমন্ত্রণটি বাতিল করা হয়েছে। নতুন আমন্ত্রণ পাঠান।');
  const alreadyMember = await prisma.organizationMember.findFirst({
    where: { organizationId: inv.organizationId, user: { email: { equals: inv.email, mode: 'insensitive' } } },
    select: { id: true },
  });
  if (alreadyMember) return fail(409, 'ALREADY_MEMBER', 'এই ইমেইল ইতিমধ্যে প্রতিষ্ঠানের সদস্য।');
  const activeMembers = await prisma.organizationMember.count({
    where: { organizationId: inv.organizationId, isActive: true },
  });
  if (activeMembers >= inv.organization.maxMembers) {
    return fail(409, 'MEMBER_LIMIT', `সদস্য সীমা (${inv.organization.maxMembers}) পূর্ণ হয়েছে।`);
  }

  const token = randomBytes(24).toString('base64url');
  const now = new Date();
  const next = await prisma.$transaction(async (tx) => {
    // Withdrawing the old token is what makes "resend" safe: one address, one working link.
    await tx.organizationInvite.update({
      where: { id: inv.id },
      data: { revokedAt: now, revokedById: actor.id },
    });
    return tx.organizationInvite.create({
      data: {
        organizationId: inv.organizationId,
        email: inv.email,
        orgRole: inv.orgRole,
        tokenHash: sha(token),
        expiresAt: new Date(now.getTime() + 72 * 3600 * 1000),
        invitedById: actor.id,
        sendCount: inv.sendCount + 1,
        lastSentAt: now,
        ...(inv.preset ? { preset: inv.preset } : {}),
        extraPermissions: inv.extraPermissions,
        deniedPermissions: inv.deniedPermissions,
      },
      select: { id: true },
    });
  });
  await sendInviteMail(inv.email, inv.organization.nameEn, token);
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'INVITE_RESEND',
    targetType: 'OrganizationInvite',
    targetId: next.id,
    organizationId: inv.organizationId,
    reason: opts.reason ?? null,
    before: { inviteId: inv.id, sendCount: inv.sendCount, expiresAt: inv.expiresAt.toISOString() },
    after: { inviteId: next.id, sendCount: inv.sendCount + 1 },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { inviteId: next.id, supersededInviteId: inv.id } };
}

/** Withdraws an invitation. Idempotent: withdrawing twice is not an error and writes no second audit row. */
export async function revokeInvite(
  actor: AdminActor,
  inviteId: string,
  reason: string | null,
  opts: { organizationId?: string } = {},
  request?: Request,
): Promise<SvcOk<{ inviteId: string; alreadyRevoked: boolean }> | SvcFail> {
  const prisma = getPrisma();
  const inv = await prisma.organizationInvite.findFirst({
    where: { id: inviteId, ...(opts.organizationId ? { organizationId: opts.organizationId } : {}) },
    select: { id: true, organizationId: true, email: true, usedAt: true, revokedAt: true },
  });
  if (!inv) return fail(404, 'NOT_FOUND', 'আমন্ত্রণটি খুঁজে পাওয়া যায়নি।');
  if (inv.usedAt) return fail(409, 'INVITE_ACCEPTED', 'এই আমন্ত্রণটি ইতিমধ্যে গ্রহণ করা হয়েছে।');
  if (inv.revokedAt) return { ok: true, value: { inviteId: inv.id, alreadyRevoked: true } };
  await prisma.organizationInvite.update({
    where: { id: inv.id },
    data: { revokedAt: new Date(), revokedById: actor.id },
  });
  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'INVITE_REVOKE',
    targetType: 'OrganizationInvite',
    targetId: inv.id,
    organizationId: inv.organizationId,
    reason,
    after: { email: inv.email, revoked: true },
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { inviteId: inv.id, alreadyRevoked: false } };
}

export const acceptInviteSchema = z.object({ token: z.string().min(16), password: z.string().min(10).max(128) });
export async function acceptInvite(input: unknown): Promise<SvcOk<{ organizationId: string }> | SvcFail> {
  const p = acceptInviteSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', 'পাসওয়ার্ড কমপক্ষে ১০ অক্ষরের হতে হবে।');
  const prisma = getPrisma();
  const inv = await prisma.organizationInvite.findUnique({ where: { tokenHash: sha(p.data.token) }, include: { organization: true } });
  if (!inv || inv.usedAt || inv.revokedAt || inv.expiresAt.getTime() < Date.now()) return fail(410, 'INVITE_INVALID', 'আমন্ত্রণটি অকার্যকর বা মেয়াদোত্তীর্ণ।');
  if (inv.organization.status === OrganizationStatus.SUSPENDED) return fail(403, 'ORG_SUSPENDED', 'Organisation suspended');
  const existing = await prisma.user.findFirst({ where: { email: { equals: inv.email, mode: 'insensitive' } } });
  if (existing && existing.role !== UserRole.ORG_USER) return fail(409, 'EMAIL_IN_USE', 'এই ইমেইল দিয়ে অন্য ধরনের অ্যাকাউন্ট আছে।');
  const hash = await bcrypt.hash(p.data.password, 12);
  await prisma.$transaction(async (tx) => {
    const user = existing
      ? await tx.user.update({ where: { id: existing.id }, data: { passwordHash: hash, status: UserStatus.ACTIVE } })
      : await tx.user.create({ data: { email: inv.email, passwordHash: hash, role: UserRole.ORG_USER, status: UserStatus.ACTIVE } });
    await tx.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: inv.organizationId, userId: user.id } },
      create: {
        organizationId: inv.organizationId,
        userId: user.id,
        orgRole: inv.orgRole,
        invitedById: inv.invitedById,
        acceptedAt: new Date(),
        preset: inv.preset,
        extraPermissions: inv.extraPermissions,
        deniedPermissions: inv.deniedPermissions,
      },
      update: {
        orgRole: inv.orgRole,
        isActive: true,
        acceptedAt: new Date(),
        preset: inv.preset,
        extraPermissions: inv.extraPermissions,
        deniedPermissions: inv.deniedPermissions,
      },
    });
    await tx.organizationInvite.update({ where: { id: inv.id }, data: { usedAt: new Date() } });
  });
  // An existing user got a new password through the invite: every older portal session must stop working.
  if (existing) await revokePortalSessionsForUser(existing.id, 'password_changed');
  return { ok: true, value: { organizationId: inv.organizationId } };
}

export async function createGrant(actor: AdminActor, orgId: string, input: unknown, request?: Request): Promise<SvcOk<{ id: string }> | SvcFail> {
  const p = grantSchema.safeParse(input);
  if (!p.success) return fail(422, 'INVALID_INPUT', p.error.issues[0]?.message ?? 'Invalid input');
  const prisma = getPrisma();
  const org = await prisma.organization.findUnique({ where: { id: orgId } });
  if (!org) return fail(404, 'NOT_FOUND', 'Organisation not found');
  const d = p.data;
  const allowed: Record<OrganizationType, readonly string[]> = {
    MEDICINE_COMPANY: ['MEDICINE_USAGE'],
    SEMEN_COMPANY: ['SEMEN_USAGE'],
    REGULATOR: ['DOCTOR_REGISTRY', 'COMPLIANCE', 'CASE_REVIEW', 'DISEASE_SURVEILLANCE', 'MEDICINE_USAGE'],
    GOVT_AUTHORITY: ['DISEASE_SURVEILLANCE', 'MEDICINE_USAGE', 'SEMEN_USAGE', 'COMPLIANCE'],
  };
  if (!allowed[org.type].includes(d.dataset)) return fail(422, 'DATASET_NOT_ALLOWED', `${org.type} cannot hold ${d.dataset}`);
  if ((org.type === 'MEDICINE_COMPANY' || org.type === 'SEMEN_COMPANY') && d.level !== 'AGGREGATE') return fail(422, 'LEVEL_NOT_ALLOWED', 'Companies get aggregate data only');
  if (d.level !== 'IDENTIFIED' && org.type !== 'REGULATOR' && d.level === 'DEIDENTIFIED') return fail(422, 'LEVEL_NOT_ALLOWED', 'De-identified access is for the Veterinary Council');
  const g = await prisma.dataAccessGrant.create({
    data: {
      organizationId: orgId,
      dataset: d.dataset,
      level: d.level,
      legalBasis: d.legalBasis,
      caseRef: d.caseRef ?? null,
      validUntil: d.validUntil ?? null,
      approvedById: actor.id,
    },
  });
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: 'GRANT_CREATE', targetType: 'DataAccessGrant', targetId: g.id, organizationId: orgId, reason: d.legalBasis, after: { dataset: d.dataset, level: d.level, caseRef: d.caseRef ?? null }, ...(request ? { request } : {}) });
  return { ok: true, value: { id: g.id } };
}

export async function revokeGrant(actor: AdminActor, grantId: string, reason: string, request?: Request): Promise<SvcOk<{ id: string }> | SvcFail> {
  if (!reason.trim()) return fail(422, 'REASON_REQUIRED', 'Reason required');
  const prisma = getPrisma();
  const g = await prisma.dataAccessGrant.findUnique({ where: { id: grantId } });
  if (!g) return fail(404, 'NOT_FOUND', 'Grant not found');
  if (g.revokedAt) return { ok: true, value: { id: g.id } };
  await prisma.dataAccessGrant.update({ where: { id: grantId }, data: { revokedAt: new Date(), revokedById: actor.id, revokeReason: reason } });
  await recordAdminAudit({ actorUserId: actor.id, actorRole: actor.role, action: 'GRANT_REVOKE', targetType: 'DataAccessGrant', targetId: grantId, organizationId: g.organizationId, reason, ...(request ? { request } : {}) });
  return { ok: true, value: { id: g.id } };
}
