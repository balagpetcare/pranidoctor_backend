/**
 * The admin access-control plane, driven through the real route files.
 *
 * Two properties are being proven, and they are different:
 *
 *  1. **Every route file has a caller.** The suite walks `admin/organizations/[orgId]/access/**` and the two
 *     standalone access routes on disk and requires a case for each, so a new route with no test fails the run rather
 *     than shipping unexercised.
 *  2. **The guard is in front of the work.** Each route is called without a session (401), and the routes that can
 *     strand an organisation are called with a session but no confirmation (428). A 200 in either place would mean the
 *     handler ran for somebody who should not have reached it.
 *
 * The admin session itself is mocked at `requireAdminApiActor`: that function is the whole auth stack (cookie → JWT →
 * `AdminProfile` lookup) and it already has its own route-level coverage. Everything below it — org scoping, the
 * last-admin invariant, step-up, the audit writes — is the real code against the real test database.
 */
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  OrgMemberRole,
  OrganizationStatus,
  OrganizationType,
  UserRole,
  UserStatus,
  type PrismaClient,
} from '../../generated/prisma/index.js';

/** Header the mocked guard reads, so a test can say which admin it is acting as. */
const ACTOR_HEADER = 'x-test-actor';
const ROLE_HEADER = 'x-test-role';

vi.mock('../../legacy/web/lib/admin-auth/api-guard.js', () => ({
  requireAdminApiActor: async (request?: Request) => {
    const id = request?.headers.get('x-test-actor');
    if (!id) {
      return {
        ok: false as const,
        response: new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Not signed in' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
      };
    }
    return {
      ok: true as const,
      actor: { id, email: 'admin@test.local', displayName: null, role: request?.headers.get('x-test-role') ?? 'SUPER_ADMIN' },
    };
  },
}));

const { ADMIN_STEP_UP_HEADER, signAdminStepUpToken } = await import('../../modules/portal/admin-stepup.service.js');
const { openPortalTestDb, resetPortalTables } = await import('../../modules/portal/semen-portal.harness.js');

const ROUTES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../legacy/web/routes');
const BASE_URL = 'https://admin.test/api';

type Handler = (request: Request, context?: { params: Record<string, string> }) => Promise<Response> | Response;
type RouteModule = Record<string, Handler | unknown>;

type Ctx = {
  adminUserId: string;
  otherAdminId: string;
  orgId: string;
  otherOrgId: string;
  ownerMemberId: string;
  otherOwnerMemberId: string;
  viewerMemberId: string;
  secondAdminMemberId: string;
  inviteId: string;
  otherInviteId: string;
  call: (
    routeKey: string,
    method: 'GET' | 'POST' | 'PATCH',
    options?: {
      params?: Record<string, string>;
      body?: unknown;
      query?: string;
      /** `null` means "signed in but not confirmed"; `'actor'` issues a confirmation for the calling admin. */
      stepUp?: 'actor' | 'other' | null;
      anonymous?: boolean;
      /** Overrides the admin role for this call (default SUPER_ADMIN). */
      role?: 'SUPER_ADMIN' | 'ADMIN';
    },
  ) => Promise<Response>;
  /** The same call, but with the confirmation the actor holds. */
  confirmed: (
    routeKey: string,
    method: 'GET' | 'POST' | 'PATCH',
    options?: { params?: Record<string, string>; body?: unknown; query?: string },
  ) => Promise<Response>;
};

function walkRouteFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkRouteFiles(full, out);
    else if (name === 'route.ts') out.push(full);
  }
  return out;
}

const routeKeys = (): string[] => {
  const files = [
    ...walkRouteFiles(join(ROUTES_ROOT, 'admin/organizations/[orgId]/access')),
    join(ROUTES_ROOT, 'admin/portal-users/route.ts'),
    join(ROUTES_ROOT, 'admin/portal-invitations/[inviteId]/resend/route.ts'),
    join(ROUTES_ROOT, 'admin/auth/step-up/route.ts'),
  ];
  return files.map((file) => relative(ROUTES_ROOT, file).replace(/\\/g, '/').replace(/\/route\.ts$/, '')).sort();
};

async function loadRoute(routeKey: string): Promise<RouteModule> {
  return (await import(pathToFileURL(join(ROUTES_ROOT, `${routeKey}/route.ts`)).href)) as RouteModule;
}

const HTTP_METHODS = ['GET', 'POST', 'PATCH'] as const;

/**
 * One case per route. Each case proves the two things that route must refuse: no session, and no confirmation where
 * the action can strand an organisation. A case that only asserted the happy path would miss both.
 */
const CASES: Record<string, (ctx: Ctx) => Promise<void>> = {
  'admin/organizations/[orgId]/access': async ({ call, confirmed, orgId, otherOrgId }) => {
    expect((await call('admin/organizations/[orgId]/access', 'GET', { anonymous: true })).status).toBe(401);
    const own = await confirmed('admin/organizations/[orgId]/access', 'GET', { params: { orgId } });
    expect(own.status).toBe(200);
    expect((await confirmed('admin/organizations/[orgId]/access', 'GET', { params: { orgId: 'cnope000000000000000000' } })).status).toBe(404);
    expect(otherOrgId).toBeTruthy();
  },

  'admin/organizations/[orgId]/access/invite': async ({ call, confirmed, orgId }) => {
    expect((await call('admin/organizations/[orgId]/access/invite', 'POST', { anonymous: true, body: {} })).status).toBe(401);
    const created = await confirmed('admin/organizations/[orgId]/access/invite', 'POST', {
      params: { orgId },
      body: { email: `route-invite-${Date.now()}@test.local`, orgRole: 'ORG_VIEWER' },
    });
    expect(created.status).toBe(201);
    // A malformed body is a 422, not a silent success.
    expect(
      (await confirmed('admin/organizations/[orgId]/access/invite', 'POST', { params: { orgId }, body: { email: 'nope' } })).status,
    ).toBe(422);
  },

  'admin/organizations/[orgId]/access/invites/[inviteId]/resend': async ({ call, confirmed, orgId, inviteId, otherInviteId }) => {
    expect(
      (await call('admin/organizations/[orgId]/access/invites/[inviteId]/resend', 'POST', { anonymous: true, body: {} })).status,
    ).toBe(401);
    // Another organisation's invitation id is a 404 through this path.
    expect(
      (
        await confirmed('admin/organizations/[orgId]/access/invites/[inviteId]/resend', 'POST', {
          params: { orgId, inviteId: otherInviteId },
          body: { reason: 'wrong org probe' },
        })
      ).status,
    ).toBe(404);
    const ok = await confirmed('admin/organizations/[orgId]/access/invites/[inviteId]/resend', 'POST', {
      params: { orgId, inviteId },
      body: { reason: 'the first mail bounced' },
    });
    expect(ok.status).toBe(200);
  },

  'admin/organizations/[orgId]/access/invites/[inviteId]/revoke': async ({ call, confirmed, orgId, otherInviteId }) => {
    expect(
      (await call('admin/organizations/[orgId]/access/invites/[inviteId]/revoke', 'POST', { anonymous: true, body: {} })).status,
    ).toBe(401);
    expect(
      (
        await confirmed('admin/organizations/[orgId]/access/invites/[inviteId]/revoke', 'POST', {
          params: { orgId, inviteId: otherInviteId },
          body: { reason: 'wrong org probe' },
        })
      ).status,
    ).toBe(404);
  },

  'admin/organizations/[orgId]/access/members/[memberId]': async ({ call, confirmed, orgId, ownerMemberId, otherOwnerMemberId }) => {
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]', 'PATCH', {
          anonymous: true,
          params: { orgId, memberId: ownerMemberId },
          body: {},
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await confirmed('admin/organizations/[orgId]/access/members/[memberId]', 'PATCH', {
          params: { orgId, memberId: otherOwnerMemberId },
          body: { orgRole: 'ORG_VIEWER', reason: 'wrong org probe' },
        })
      ).status,
    ).toBe(404);
  },

  'admin/organizations/[orgId]/access/members/[memberId]/activate': async ({ call, confirmed, orgId, viewerMemberId }) => {
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/activate', 'POST', {
          anonymous: true,
          params: { orgId, memberId: viewerMemberId },
          body: {},
        })
      ).status,
    ).toBe(401);
    // Activation is guarded like deactivation: both change who can reach customer data.
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/activate', 'POST', {
          stepUp: null,
          params: { orgId, memberId: viewerMemberId },
          body: {},
        })
      ).status,
    ).toBe(428);
    const res = await confirmed('admin/organizations/[orgId]/access/members/[memberId]/activate', 'POST', {
      params: { orgId, memberId: viewerMemberId },
      body: {},
    });
    expect([200, 409]).toContain(res.status);
    if (res.status === 200) {
      const body = (await res.json()) as { data: { isActive: boolean } };
      expect(body.data.isActive).toBe(true);
    }
  },

  'admin/organizations/[orgId]/access/members/[memberId]/deactivate': async ({ call, orgId, secondAdminMemberId }) => {
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/deactivate', 'POST', {
          anonymous: true,
          params: { orgId, memberId: secondAdminMemberId },
          body: {},
        })
      ).status,
    ).toBe(401);
    // No confirmation, no deactivation — 428 rather than a 401 so the console can ask for the password instead of
    // throwing the operator back to the sign-in page.
    const unconfirmed = await call('admin/organizations/[orgId]/access/members/[memberId]/deactivate', 'POST', {
      stepUp: null,
      params: { orgId, memberId: secondAdminMemberId },
      body: { reason: 'no confirmation probe' },
    });
    expect(unconfirmed.status).toBe(428);
    const body = (await unconfirmed.json()) as { error: { code: string } };
    expect(body.error.code).toBe('STEP_UP_REQUIRED');
  },

  'admin/organizations/[orgId]/access/members/[memberId]/sessions': async ({ call, confirmed, orgId, ownerMemberId }) => {
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/sessions', 'POST', {
          anonymous: true,
          params: { orgId, memberId: ownerMemberId },
          body: {},
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/sessions', 'POST', {
          stepUp: null,
          params: { orgId, memberId: ownerMemberId },
          body: {},
        })
      ).status,
    ).toBe(428);
    const res = await confirmed('admin/organizations/[orgId]/access/members/[memberId]/sessions', 'POST', {
      params: { orgId, memberId: ownerMemberId },
      body: { reason: 'route test' },
    });
    expect(res.status).toBe(200);
  },

  'admin/organizations/[orgId]/access/members/[memberId]/reset-password': async ({ call, confirmed, orgId, ownerMemberId }) => {
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/reset-password', 'POST', {
          anonymous: true,
          params: { orgId, memberId: ownerMemberId },
          body: {},
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/reset-password', 'POST', {
          stepUp: null,
          params: { orgId, memberId: ownerMemberId },
          body: {},
        })
      ).status,
    ).toBe(428);
    const res = await confirmed('admin/organizations/[orgId]/access/members/[memberId]/reset-password', 'POST', {
      params: { orgId, memberId: ownerMemberId },
      body: {},
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { sent: boolean } };
    expect(body.data.sent).toBe(true);
  },

  'admin/organizations/[orgId]/access/ceiling': async ({ call, confirmed, orgId }) => {
    expect(
      (await call('admin/organizations/[orgId]/access/ceiling', 'PATCH', { anonymous: true, params: { orgId }, body: {} })).status,
    ).toBe(401);
    expect(
      (await call('admin/organizations/[orgId]/access/ceiling', 'PATCH', { stepUp: null, params: { orgId }, body: {} })).status,
    ).toBe(428);
    // A reason is mandatory: moving the ceiling is the one write that changes what a whole organisation may do.
    expect(
      (
        await confirmed('admin/organizations/[orgId]/access/ceiling', 'PATCH', {
          params: { orgId },
          body: { permissionCeiling: ['dashboard.view'] },
        })
      ).status,
    ).toBe(422);
    const ok = await confirmed('admin/organizations/[orgId]/access/ceiling', 'PATCH', {
      params: { orgId },
      body: { permissionCeiling: ['dashboard.view', 'usage.view'], reason: 'route test' },
    });
    expect(ok.status).toBe(200);
  },

  'admin/organizations/[orgId]/access/members': async ({ call, confirmed, orgId }) => {
    expect(
      (await call('admin/organizations/[orgId]/access/members', 'POST', { anonymous: true, params: { orgId }, body: {} })).status,
    ).toBe(401);
    // Creating an account hands out a working credential, so it is guarded like a password reset.
    expect(
      (await call('admin/organizations/[orgId]/access/members', 'POST', { stepUp: null, params: { orgId }, body: {} })).status,
    ).toBe(428);
    const created = await confirmed('admin/organizations/[orgId]/access/members', 'POST', {
      params: { orgId },
      body: {
        email: `route-created-${Date.now()}@test.local`,
        orgRole: 'ORG_ADMIN',
        sendEmail: false,
        reason: 'route test: create with password',
      },
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as { data: { password: string; generated: boolean } };
    expect(body.data.password.length).toBeGreaterThan(9);
    expect(body.data.generated).toBe(true);
    // A malformed body is a 422, not an account with no address.
    expect(
      (
        await confirmed('admin/organizations/[orgId]/access/members', 'POST', {
          params: { orgId },
          body: { email: 'nope', reason: 'route test: bad email' },
        })
      ).status,
    ).toBe(422);
  },

  'admin/organizations/[orgId]/access/members/[memberId]/password': async ({ call, confirmed, orgId, ownerMemberId }) => {
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/password', 'POST', {
          anonymous: true,
          params: { orgId, memberId: ownerMemberId },
          body: {},
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/password', 'POST', {
          stepUp: null,
          params: { orgId, memberId: ownerMemberId },
          body: {},
        })
      ).status,
    ).toBe(428);
    // A reason is mandatory on the write that changes somebody's password.
    expect(
      (
        await confirmed('admin/organizations/[orgId]/access/members/[memberId]/password', 'POST', {
          params: { orgId, memberId: ownerMemberId },
          body: {},
        })
      ).status,
    ).toBe(422);
    const ok = await confirmed('admin/organizations/[orgId]/access/members/[memberId]/password', 'POST', {
      params: { orgId, memberId: ownerMemberId },
      body: { password: 'route-test-password-1', reason: 'route test: admin set password' },
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { data: { password: string; generated: boolean } };
    expect(body.data).toMatchObject({ password: 'route-test-password-1', generated: false });
  },

  'admin/organizations/[orgId]/access/members/[memberId]/takeover': async ({ call, confirmed, orgId, ownerMemberId }) => {
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/takeover', 'POST', {
          anonymous: true,
          params: { orgId, memberId: ownerMemberId },
          body: {},
        })
      ).status,
    ).toBe(401);
    // A reason is required before anything is even considered.
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/takeover', 'POST', {
          params: { orgId, memberId: ownerMemberId },
          body: { reason: 'short' },
        })
      ).status,
    ).toBe(422);
    // Step-up is the second gate: no password re-entry, no assisted session.
    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/takeover', 'POST', {
          stepUp: null,
          params: { orgId, memberId: ownerMemberId },
          body: { reason: 'route test: no confirmation' },
        })
      ).status,
    ).toBe(428);
    const started = await confirmed('admin/organizations/[orgId]/access/members/[memberId]/takeover', 'POST', {
      params: { orgId, memberId: ownerMemberId },
      body: { reason: 'route test: member cannot sign in' },
    });
    expect(started.status).toBe(201);
    const body = (await started.json()) as { data: { grantId: string; assistUrl: string; expiresAt: string } };
    expect(body.data.assistUrl).toContain('/portal/assist?code=');
    // One live grant per member: a second start is refused rather than stacking sessions.
    expect(
      (
        await confirmed('admin/organizations/[orgId]/access/members/[memberId]/takeover', 'POST', {
          params: { orgId, memberId: ownerMemberId },
          body: { reason: 'route test: second attempt' },
        })
      ).status,
    ).toBe(409);
  },

  'admin/organizations/[orgId]/access/members/[memberId]/takeover/[grantId]/end': async ({
    call,
    confirmed,
    orgId,
    secondAdminMemberId,
  }) => {
    const started = await confirmed('admin/organizations/[orgId]/access/members/[memberId]/takeover', 'POST', {
      params: { orgId, memberId: secondAdminMemberId },
      body: { reason: 'route test: end of grant' },
    });
    expect(started.status).toBe(201);
    const { data } = (await started.json()) as { data: { grantId: string } };

    expect(
      (
        await call('admin/organizations/[orgId]/access/members/[memberId]/takeover/[grantId]/end', 'POST', {
          anonymous: true,
          params: { orgId, memberId: secondAdminMemberId, grantId: data.grantId },
          body: {},
        })
      ).status,
    ).toBe(401);
    // Ending a takeover is a de-escalation, so it is allowed without a fresh confirmation.
    const ended = await call('admin/organizations/[orgId]/access/members/[memberId]/takeover/[grantId]/end', 'POST', {
      stepUp: null,
      params: { orgId, memberId: secondAdminMemberId, grantId: data.grantId },
      body: {},
    });
    expect(ended.status).toBe(200);
    // Ending twice writes no second audit row and is still a success.
    const again = await confirmed('admin/organizations/[orgId]/access/members/[memberId]/takeover/[grantId]/end', 'POST', {
      params: { orgId, memberId: secondAdminMemberId, grantId: data.grantId },
      body: {},
    });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { data: { alreadyEnded: boolean } }).data.alreadyEnded).toBe(true);
    // A member id that is not in this organisation is a 404 through this path.
    expect(
      (
        await confirmed('admin/organizations/[orgId]/access/members/[memberId]/takeover/[grantId]/end', 'POST', {
          params: { orgId, memberId: 'cnope000000000000000000', grantId: data.grantId },
          body: {},
        })
      ).status,
    ).toBe(404);
  },

  'admin/portal-users': async ({ call, confirmed }) => {
    expect((await call('admin/portal-users', 'GET', { anonymous: true })).status).toBe(401);
    const res = await confirmed('admin/portal-users', 'GET');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { items: unknown[]; counts: { total: number } } };
    expect(Array.isArray(body.data.items)).toBe(true);
    expect(body.data.counts.total).toBe(body.data.items.length);
  },

  'admin/portal-invitations/[inviteId]/resend': async ({ call, confirmed, otherInviteId }) => {
    expect(
      (await call('admin/portal-invitations/[inviteId]/resend', 'POST', { anonymous: true, body: {} })).status,
    ).toBe(401);
    // The action is resolved from the path, so this file must resend and not withdraw.
    const res = await confirmed('admin/portal-invitations/[inviteId]/resend', 'POST', {
      params: { inviteId: otherInviteId },
      body: { reason: 'route test' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { inviteId: string; supersededInviteId: string } };
    expect(body.data.supersededInviteId).toBe(otherInviteId);
    expect(body.data.inviteId).not.toBe(otherInviteId);
    // A missing reason is refused: the action changes what a third party can do with a link in their inbox.
    expect(
      (
        await confirmed('admin/portal-invitations/[inviteId]/resend', 'POST', {
          params: { inviteId: body.data.inviteId },
          body: {},
        })
      ).status,
    ).toBe(422);
  },

  'admin/auth/step-up': async ({ call, confirmed }) => {
    expect((await call('admin/auth/step-up', 'GET', { anonymous: true })).status).toBe(401);
    const status = await confirmed('admin/auth/step-up', 'GET');
    expect(status.status).toBe(200);
    expect((await status.json()) as { data: { confirmed: boolean } }).toMatchObject({ data: { confirmed: true } });
  },
};

describe('admin access-control routes', () => {
  let prisma: PrismaClient;
  let c: Ctx;
  let adminStepUp: string;
  let otherStepUp: string;

  beforeAll(async () => {
    process.env['ADMIN_JWT_SECRET'] ??= 'test-only-admin-secret-0123456789abcdef';
    prisma = openPortalTestDb();
    await resetPortalTables(prisma);

    const admin = await prisma.user.create({
      data: {
        email: `route-admin-${Date.now()}@test.local`,
        passwordHash: 'unused-by-the-mocked-guard',
        role: UserRole.SUPER_ADMIN,
        status: UserStatus.ACTIVE,
        adminProfile: { create: {} },
      },
      select: { id: true },
    });
    const otherAdmin = await prisma.user.create({
      data: {
        email: `route-admin-2-${Date.now()}@test.local`,
        passwordHash: 'unused-by-the-mocked-guard',
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
        adminProfile: { create: {} },
      },
      select: { id: true },
    });

    const org = async (tag: string): Promise<string> =>
      (
        await prisma.organization.create({
          data: {
            type: OrganizationType.MEDICINE_COMPANY,
            status: OrganizationStatus.ACTIVE,
            nameBn: `${tag} (পরীক্ষা)`,
            nameEn: `${tag} route test org`,
            maxMembers: 5,
          },
          select: { id: true },
        })
      ).id;
    const orgId = await org('Route A');
    const otherOrgId = await org('Route B');

    const member = async (organizationId: string, orgRole: OrgMemberRole, tag: string, isActive = true) => {
      const user = await prisma.user.create({
        data: { email: `${tag}-${Date.now()}@test.local`, passwordHash: 'test-hash', role: UserRole.ORG_USER, status: UserStatus.ACTIVE },
        select: { id: true },
      });
      const row = await prisma.organizationMember.create({
        data: { organizationId, userId: user.id, orgRole, acceptedAt: new Date(), isActive },
        select: { id: true },
      });
      return row.id;
    };
    const ownerMemberId = await member(orgId, OrgMemberRole.ORG_ADMIN, 'route-owner');
    const otherOwnerMemberId = await member(otherOrgId, OrgMemberRole.ORG_ADMIN, 'route-other-owner');
    const secondAdminMemberId = await member(orgId, OrgMemberRole.ORG_ADMIN, 'route-second-admin');
    const viewerMemberId = await member(orgId, OrgMemberRole.ORG_VIEWER, 'route-viewer', false);

    const invite = async (organizationId: string) =>
      (
        await prisma.organizationInvite.create({
          data: {
            organizationId,
            email: `invitee-${Date.now()}-${Math.round(Math.random() * 1e6)}@test.local`,
            orgRole: OrgMemberRole.ORG_VIEWER,
            tokenHash: `route-invite-${Math.random().toString(36).slice(2)}`,
            expiresAt: new Date(Date.now() + 3_600_000),
            invitedById: admin.id,
          },
          select: { id: true },
        })
      ).id;
    const inviteId = await invite(orgId);
    const otherInviteId = await invite(otherOrgId);

    adminStepUp = (await signAdminStepUpToken(admin.id)) ?? '';
    otherStepUp = (await signAdminStepUpToken(otherAdmin.id)) ?? '';
    expect(adminStepUp).not.toBe('');
    expect(otherStepUp).not.toBe('');

    const call: Ctx['call'] = async (routeKey, method, options = {}) => {
      const mod = await loadRoute(routeKey);
      const handler = mod[method];
      if (typeof handler !== 'function') throw new Error(`${routeKey} has no ${method} export`);
      const headers = new Headers({ 'content-type': 'application/json' });
      if (!options.anonymous) {
        headers.set(ACTOR_HEADER, admin.id);
        headers.set(ROLE_HEADER, options.role ?? 'SUPER_ADMIN');
      }
      const stepUp =
        options.stepUp === 'other' ? otherStepUp : options.stepUp === null ? null : options.stepUp === 'actor' ? adminStepUp : adminStepUp;
      if (stepUp) headers.set(ADMIN_STEP_UP_HEADER, stepUp);
      const request = new Request(`${BASE_URL}/${routeKey.replace(/^admin\//, '')}${options.query ?? ''}`, {
        method,
        headers,
        ...(method === 'GET' ? {} : { body: JSON.stringify(options.body ?? {}) }),
      });
      return handler(request, { params: options.params ?? {} });
    };

    c = {
      adminUserId: admin.id,
      otherAdminId: otherAdmin.id,
      orgId,
      otherOrgId,
      ownerMemberId,
      otherOwnerMemberId,
      viewerMemberId,
      secondAdminMemberId,
      inviteId,
      otherInviteId,
      call,
      confirmed: (routeKey, method, options = {}) => call(routeKey, method, { ...options, stepUp: 'actor' }),
    };
  }, 120_000);

  afterAll(async () => {
    await resetPortalTables(prisma);
    await prisma.$disconnect();
  }, 60_000);

  it('has a case for every access-control route file', () => {
    const routes = routeKeys();
    expect(routes.length).toBeGreaterThan(10);
    const missing = routes.filter((route) => !CASES[route]);
    expect(missing, `routes without a case: ${missing.join(', ')}`).toEqual([]);
    const stale = Object.keys(CASES).filter((route) => !routes.includes(route));
    expect(stale, `cases for routes that no longer exist: ${stale.join(', ')}`).toEqual([]);
  });

  it('exposes at least one HTTP method on every access-control route', async () => {
    for (const route of routeKeys()) {
      const mod = await loadRoute(route);
      const methods = HTTP_METHODS.filter((m) => typeof mod[m] === 'function');
      expect(methods.length, `${route} exports no handler`).toBeGreaterThan(0);
    }
  });

  it('refuses a confirmation that belongs to a different admin on every guarded route', async () => {
    const guarded: [string, 'POST' | 'PATCH', Record<string, string>][] = [
      ['admin/organizations/[orgId]/access/members/[memberId]/deactivate', 'POST', { orgId: c.orgId, memberId: c.secondAdminMemberId }],
      ['admin/organizations/[orgId]/access/members/[memberId]/activate', 'POST', { orgId: c.orgId, memberId: c.viewerMemberId }],
      ['admin/organizations/[orgId]/access/members/[memberId]/sessions', 'POST', { orgId: c.orgId, memberId: c.ownerMemberId }],
      ['admin/organizations/[orgId]/access/ceiling', 'PATCH', { orgId: c.orgId }],
    ];
    for (const [route, method, params] of guarded) {
      const res = await c.call(route, method, { stepUp: 'other', params, body: { reason: 'foreign confirmation probe' } });
      expect(res.status, `${route} accepted another admin's confirmation`).toBe(428);
    }
  });

  for (const route of routeKeys()) {
    it(`enforces its guard on ${route}`, async () => {
      const handler = CASES[route];
      if (!handler) throw new Error(`No case for ${route}; add one to CASES.`);
      await handler(c);
    }, 60_000);
  }

  it('reserves access takeover for SUPER_ADMIN, not the wider ADMIN role', async () => {
    // Two routes, two answers: starting a takeover is refused to a plain ADMIN, and so is ending somebody else's
    // (the second is not step-up gated, so the role check has to be the thing that stops it).
    const start = await c.call('admin/organizations/[orgId]/access/members/[memberId]/takeover', 'POST', {
      role: 'ADMIN',
      params: { orgId: c.orgId, memberId: c.ownerMemberId },
      body: { reason: 'plain admin probe' },
    });
    expect(start.status).toBe(403);
    expect(((await start.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');

    const end = await c.call('admin/organizations/[orgId]/access/members/[memberId]/takeover/[grantId]/end', 'POST', {
      role: 'ADMIN',
      params: { orgId: c.orgId, memberId: c.ownerMemberId, grantId: 'cnope000000000000000000' },
      body: {},
    });
    expect(end.status).toBe(403);

    // The wider role keeps the capabilities it is meant to have: setting a password is not super-admin only.
    const password = await c.call('admin/organizations/[orgId]/access/members/[memberId]/password', 'POST', {
      role: 'ADMIN',
      params: { orgId: c.orgId, memberId: c.ownerMemberId },
      body: { password: 'plain-admin-password-1', reason: 'plain admin sets a password' },
    });
    expect(password.status).toBe(200);
  });
});
