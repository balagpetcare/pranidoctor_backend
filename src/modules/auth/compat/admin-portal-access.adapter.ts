/**
 * Access control for every external organisation, for the admin console.
 *
 * `/api/admin/organizations/:orgId/access/**` is the type-agnostic control plane: presets, per-member permissions,
 * activate/deactivate, forced logout, password-reset links and pending invitations with their expiry. It works for
 * MEDICINE_COMPANY, SEMEN_COMPANY, REGULATOR and GOVT_AUTHORITY alike, because the rules live in
 * `portal-access.service.ts` and `portal-permissions.ts` rather than in a semen-specific copy.
 *
 * The actions that can lock a customer out — suspending the organisation, moving the permission ceiling, deactivating
 * an owner — additionally require **step-up**: the admin re-enters their own password and the short-lived token is
 * sent back in `x-admin-step-up`. See `admin-stepup.service.ts` for why password re-entry is the factor used here.
 */
import { OrganizationType } from '../../../generated/prisma/index.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';

import type { AdminActor, SvcFail } from '../../portal/organization.service.js';
import {
  getOrgAccess,
  inviteOrgMember,
  resendOrgInvite,
  revokeOrgInvite,
  revokeOrgMemberSessions,
  sendOrgMemberPasswordResetLink,
  setOrgMemberActive,
  setOrgPermissionCeiling,
  updateOrgMember,
} from '../../portal/portal-access.service.js';
import { issueAdminStepUp, requireAdminStepUp, verifyAdminStepUpToken } from '../../portal/admin-stepup.service.js';
import {
  createOrgMemberWithPassword,
  endOrgMemberTakeover,
  setOrgMemberPassword,
  startOrgMemberTakeover,
  type ActiveTakeover,
} from '../../portal/portal-admin-control.service.js';

type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };

async function guard(request: Request): Promise<{ ok: true; actor: AdminActor } | { ok: false; response: Response }> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a;
  if (a.actor.role !== 'ADMIN' && a.actor.role !== 'SUPER_ADMIN') {
    return { ok: false, response: jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) };
  }
  return { ok: true, actor: { id: a.actor.id, role: a.actor.role } };
}

/** Guard plus a fresh password re-entry, for the actions that can strand an organisation. */
async function guarded(
  request: Request,
): Promise<{ ok: true; actor: AdminActor } | { ok: false; response: Response }> {
  const g = await guard(request);
  if (!g.ok) return g;
  const stepUp = await requireAdminStepUp(request, g.actor.id);
  if (stepUp) return { ok: false, response: stepUp };
  return g;
}

async function param(ctx: Ctx | undefined, key: string): Promise<string> {
  const p = await ctx?.params;
  return typeof p?.[key] === 'string' ? (p[key] as string) : '';
}

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

const err = (f: SvcFail): Response => jsonError(f.code, f.message, f.status);

// ── step-up ─────────────────────────────────────────────────────────────────────────────────────────────

export async function handleAdminStepUp(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await issueAdminStepUp(g.actor.id, await body(request), request);
  return r.ok ? jsonOk({ token: r.token, expiresIn: r.expiresIn }) : jsonError(r.code, r.message, r.status);
}

/** Lets the console ask "am I still confirmed?" before it renders a destructive button as enabled. */
export async function handleAdminStepUpStatus(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const token = request.headers.get('x-admin-step-up');
  const verified = await verifyAdminStepUpToken(token);
  const valid = verified !== null && verified.sub === g.actor.id;
  return jsonOk({
    confirmed: valid,
    expiresAt: valid && verified ? verified.expiresAt.toISOString() : null,
  });
}

// ── access view ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * `GET /api/admin/portal-users`
 *
 * One directory of every portal account across every organisation type, because "who can sign in to the external
 * portal" is a single question. It is a read: the writes live under `/organizations/:orgId/access/**` so that each
 * one is scoped to the organisation named in the path and cannot be reached by a mistyped member id.
 *
 * `?type=` narrows the directory to one organisation type. That is the "Portal admins" page: the same rows, the same
 * shape, filtered — not a second list that could drift from this one.
 */
export async function handlePortalUserList(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
  const typeParam = (url.searchParams.get('type') ?? '').trim().toUpperCase();
  const type = (Object.values(OrganizationType) as string[]).includes(typeParam)
    ? (typeParam as OrganizationType)
    : null;
  if (typeParam && !type) return jsonError('INVALID_TYPE', 'অজানা প্রতিষ্ঠান ধরন।', 422);

  const members = await getPrisma().organizationMember.findMany({
    where: {
      ...(q ? { user: { email: { contains: q, mode: 'insensitive' as const } } } : {}),
      ...(type ? { organization: { type } } : {}),
    },
    orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    take: 500,
    select: {
      id: true,
      userId: true,
      orgRole: true,
      preset: true,
      isActive: true,
      lastLoginAt: true,
      acceptedAt: true,
      user: { select: { email: true, status: true } },
      organization: { select: { id: true, nameBn: true, nameEn: true, type: true, status: true } },
    },
  });

  const liveTakeovers = await getPrisma().portalAccessTakeoverGrant.findMany({
    where: { memberId: { in: members.map((m) => m.id) }, endedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, memberId: true, adminUserId: true, reason: true, startedAt: true, expiresAt: true },
  });
  const takeoverOwners = new Map<string, ActiveTakeover>();
  if (liveTakeovers.length > 0) {
    const adminIds = [...new Set(liveTakeovers.map((t) => t.adminUserId))];
    const admins = await getPrisma().user.findMany({ where: { id: { in: adminIds } }, select: { id: true, email: true } });
    const emailOf = new Map(admins.map((a) => [a.id, a.email]));
    for (const t of liveTakeovers) {
      takeoverOwners.set(t.memberId, {
        grantId: t.id,
        adminUserId: t.adminUserId,
        adminEmail: emailOf.get(t.adminUserId) ?? null,
        reason: t.reason,
        startedAt: (t.startedAt ?? t.expiresAt).toISOString(),
        expiresAt: t.expiresAt.toISOString(),
      });
    }
  }

  const counts = members.reduce(
    (acc, m) => {
      acc.total += 1;
      if (m.isActive) acc.active += 1;
      if (m.orgRole === 'ORG_ADMIN' && m.isActive) acc.admins += 1;
      if (!m.acceptedAt) acc.pending += 1;
      return acc;
    },
    { total: 0, active: 0, admins: 0, pending: 0 },
  );

  return jsonOk({
    counts,
    items: members.map((m) => ({
      memberId: m.id,
      userId: m.userId,
      email: m.user.email ?? '',
      userStatus: m.user.status,
      orgRole: m.orgRole,
      preset: m.preset,
      isActive: m.isActive,
      acceptedAt: m.acceptedAt?.toISOString() ?? null,
      lastLoginAt: m.lastLoginAt?.toISOString() ?? null,
      organization: m.organization,
      activeTakeover: takeoverOwners.get(m.id) ?? null,
    })),
  });
}

export async function handleOrgAccess(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await getOrgAccess(await param(ctx, 'orgId'));
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleOrgAccessInvite(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await inviteOrgMember(g.actor, await param(ctx, 'orgId'), await body(request), request);
  return r.ok ? jsonOk(r.value, { status: 201 }) : err(r);
}

export async function handleOrgInviteResend(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await resendOrgInvite(g.actor, await param(ctx, 'orgId'), await param(ctx, 'inviteId'), await body(request), request);
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleOrgInviteRevoke(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await revokeOrgInvite(g.actor, await param(ctx, 'orgId'), await param(ctx, 'inviteId'), await body(request), request);
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleOrgAccessMemberUpdate(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await updateOrgMember(g.actor, await param(ctx, 'orgId'), await param(ctx, 'memberId'), await body(request), request);
  return r.ok ? jsonOk(r.value) : err(r);
}

// ── admin-set passwords and access takeover (portal-admin-control.service.ts) ──────────────────────────────────

/**
 * `POST /api/admin/organizations/:orgId/access/members`
 *
 * Creates a portal account that can sign in immediately, with a password the admin typed or the server generated.
 * Step-up applies: the response contains a working credential for a tenant, which is the same class of write as
 * resetting one.
 */
export async function handleOrgAccessMemberCreate(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guarded(request);
  if (!g.ok) return g.response;
  const r = await createOrgMemberWithPassword(g.actor, await param(ctx, 'orgId'), await body(request), request);
  return r.ok ? jsonOk(r.value, { status: 201 }) : err(r);
}

/** `POST /api/admin/organizations/:orgId/access/members/:memberId/password` */
export async function handleOrgAccessMemberSetPassword(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guarded(request);
  if (!g.ok) return g.response;
  const r = await setOrgMemberPassword(
    g.actor,
    await param(ctx, 'orgId'),
    await param(ctx, 'memberId'),
    await body(request),
    request,
  );
  return r.ok ? jsonOk(r.value) : err(r);
}

/**
 * Takeover is SUPER_ADMIN only. `guard()` already refuses everyone who is not an admin; this is the second, narrower
 * check, and it is here rather than in the service so both takeover handlers are covered by reading one file.
 *
 * Ending is deliberately *not* step-up gated: ending a takeover is a de-escalation, and a control that is annoying to
 * reach is a control that stays open. Starting one, which hands out a live session, is.
 */
async function takeoverGuard(
  request: Request,
): Promise<{ ok: true; actor: AdminActor } | { ok: false; response: Response }> {
  const g = await guard(request);
  if (!g.ok) return g;
  if (g.actor.role !== 'SUPER_ADMIN') {
    return { ok: false, response: jsonError('FORBIDDEN', 'শুধু সুপার অ্যাডমিন পোর্টাল সেশন নিতে পারেন।', 403) };
  }
  return g;
}

export async function handleOrgAccessMemberTakeoverStart(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await takeoverGuard(request);
  if (!g.ok) return g.response;
  const stepUp = await requireAdminStepUp(request, g.actor.id);
  if (stepUp) return stepUp;
  const r = await startOrgMemberTakeover(
    g.actor,
    await param(ctx, 'orgId'),
    await param(ctx, 'memberId'),
    await body(request),
    request,
  );
  return r.ok ? jsonOk(r.value, { status: 201 }) : err(r);
}

export async function handleOrgAccessMemberTakeoverEnd(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await takeoverGuard(request);
  if (!g.ok) return g.response;
  const r = await endOrgMemberTakeover(
    g.actor,
    await param(ctx, 'orgId'),
    await param(ctx, 'memberId'),
    await param(ctx, 'grantId'),
    await body(request),
    request,
  );
  return r.ok ? jsonOk(r.value) : err(r);
}

async function memberActive(request: Request, ctx: Ctx | undefined, active: boolean): Promise<Response> {
  // Switching somebody off, or back on, changes who can reach customer data: password re-entry applies either way.
  const g = await guarded(request);
  if (!g.ok) return g.response;
  const payload = (await body(request)) as { reason?: unknown } | null;
  const reason = typeof payload?.reason === 'string' ? payload.reason.trim().slice(0, 300) : null;
  const r = await setOrgMemberActive(g.actor, await param(ctx, 'orgId'), await param(ctx, 'memberId'), active, reason, request);
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleOrgAccessMemberActivate(request: Request, ctx?: Ctx): Promise<Response> {
  return memberActive(request, ctx, true);
}

export async function handleOrgAccessMemberDeactivate(request: Request, ctx?: Ctx): Promise<Response> {
  return memberActive(request, ctx, false);
}

export async function handleOrgAccessMemberSessions(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guarded(request);
  if (!g.ok) return g.response;
  const r = await revokeOrgMemberSessions(g.actor, await param(ctx, 'orgId'), await param(ctx, 'memberId'), await body(request), request);
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleOrgAccessMemberResetPassword(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guarded(request);
  if (!g.ok) return g.response;
  const r = await sendOrgMemberPasswordResetLink(
    g.actor,
    await param(ctx, 'orgId'),
    await param(ctx, 'memberId'),
    await body(request),
    request,
  );
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleOrgCeilingUpdate(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guarded(request);
  if (!g.ok) return g.response;
  const r = await setOrgPermissionCeiling(g.actor, await param(ctx, 'orgId'), await body(request), request);
  return r.ok ? jsonOk(r.value) : err(r);
}
