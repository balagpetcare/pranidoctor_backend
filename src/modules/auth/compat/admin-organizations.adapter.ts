/**
 * Internal control plane for external organisations (ADMIN / SUPER_ADMIN only; SUPPORT cannot manage them):
 *   GET  /api/admin/organizations?type=&status=
 *   POST /api/admin/organizations
 *   GET  /api/admin/org-lookups               (companies / providers that can be linked)
 *   GET  /api/admin/organizations/:orgId                 (members, invites, grants)
 *   POST /api/admin/organizations/:orgId/status          { status, reason? }
 *   POST /api/admin/organizations/:orgId/invite          { email, orgRole }
 *   POST /api/admin/organizations/:orgId/grants          { dataset, level, legalBasis, caseRef?, validUntil? }
 *   POST /api/admin/organizations/:orgId/members/:memberId  { isActive?, orgRole?, extraPermissions?, deniedPermissions? }
 *   POST /api/admin/data-grants/:grantId/revoke          { reason }
 *   GET  /api/admin/audit-events?action=&targetType=&organizationId=&page=
 */
import { z } from 'zod';

import { OrganizationStatus, OrganizationType, OrgMemberRole, Prisma } from '../../../generated/prisma/index.js';
import { requireAdminApiActor } from '../../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../../legacy/web/lib/api-response.js';
import { getPrisma } from '../../../shared/database/prisma.js';
import {
  createGrant,
  createOrganization,
  revokeGrant,
  setOrganizationStatus,
  type AdminActor,
  type SvcFail,
} from '../../portal/organization.service.js';
import { requireAdminStepUp } from '../../portal/admin-stepup.service.js';
import { inviteOrgMember, setOrgMemberActive, updateOrgMember } from '../../portal/portal-access.service.js';
import { PORTAL_PERMISSIONS } from '../../portal/portal-permissions.js';

type Ctx = { params?: Promise<Record<string, string>> | Record<string, string> };

async function guard(request: Request): Promise<{ ok: true; actor: AdminActor } | { ok: false; response: Response }> {
  const a = await requireAdminApiActor(request);
  if (!a.ok) return a;
  if (a.actor.role !== 'ADMIN' && a.actor.role !== 'SUPER_ADMIN') {
    return { ok: false, response: jsonError('FORBIDDEN', 'এই কাজের অনুমতি নেই।', 403) };
  }
  return { ok: true, actor: { id: a.actor.id, role: a.actor.role } };
}

/** Guard plus a fresh password re-entry: the actions here can suspend an organisation or strand its last admin. */
async function stepUpGuard(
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

export async function handleOrgList(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const url = new URL(request.url);
  const type = url.searchParams.get('type');
  const status = url.searchParams.get('status');
  const rows = await getPrisma().organization.findMany({
    where: {
      ...(type && type in OrganizationType ? { type: type as OrganizationType } : {}),
      ...(status && status in OrganizationStatus ? { status: status as OrganizationStatus } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { _count: { select: { members: true, grants: true } } },
  });
  return jsonOk({ items: rows });
}

export async function handleOrgCreate(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await createOrganization(g.actor, await body(request), request);
  return r.ok ? jsonOk(r.value, { status: 201 }) : err(r);
}

export async function handleOrgDetail(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const id = await param(ctx, 'orgId');
  const org = await getPrisma().organization.findUnique({
    where: { id },
    include: {
      members: { include: { user: { select: { id: true, email: true, status: true } } }, orderBy: { createdAt: 'asc' } },
      invites: { where: { usedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, email: true, orgRole: true, expiresAt: true } },
      grants: { orderBy: { createdAt: 'desc' }, take: 100 },
    },
  });
  return org ? jsonOk(org) : jsonError('NOT_FOUND', 'Organisation not found', 404);
}

const statusSchema = z.object({ status: z.nativeEnum(OrganizationStatus), reason: z.string().trim().max(500).optional() });

export async function handleOrgStatus(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await stepUpGuard(request);
  if (!g.ok) return g.response;
  const p = statusSchema.safeParse(await body(request));
  if (!p.success) return jsonError('VALIDATION_ERROR', 'ইনপুট ঠিক নেই', 422);
  const r = await setOrganizationStatus(g.actor, await param(ctx, 'orgId'), p.data.status, p.data.reason ?? null, request);
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleOrgInvite(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await inviteOrgMember(g.actor, await param(ctx, 'orgId'), await body(request), request);
  return r.ok ? jsonOk(r.value, { status: 201 }) : err(r);
}

export async function handleGrantCreate(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const r = await createGrant(g.actor, await param(ctx, 'orgId'), await body(request), request);
  return r.ok ? jsonOk(r.value, { status: 201 }) : err(r);
}

const memberSchema = z.object({
  isActive: z.boolean().optional(),
  orgRole: z.nativeEnum(OrgMemberRole).optional(),
  preset: z.string().trim().max(32).optional(),
  extraPermissions: z.array(z.enum(PORTAL_PERMISSIONS)).optional(),
  deniedPermissions: z.array(z.enum(PORTAL_PERMISSIONS)).optional(),
  reason: z.string().trim().max(300).optional(),
});

/**
 * Role and permission edits go through the shared access service rather than straight to Prisma, so the
 * last-admin rule, the organisation's ceiling and the type-forbidden list apply here too. Deactivating an owner is
 * exactly the action that can strand an organisation, which is why this handler needs password re-entry as well.
 */
export async function handleMemberUpdate(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await stepUpGuard(request);
  if (!g.ok) return g.response;
  const p = memberSchema.safeParse(await body(request));
  if (!p.success) return jsonError('VALIDATION_ERROR', 'ইনপুট ঠিক নেই', 422);
  const d = p.data;
  const orgId = await param(ctx, 'orgId');
  const memberId = await param(ctx, 'memberId');

  if (d.isActive !== undefined) {
    const r = await setOrgMemberActive(g.actor, orgId, memberId, d.isActive, d.reason ?? null, request);
    if (!r.ok) return err(r);
    if (Object.keys(d).every((k) => k === 'isActive' || k === 'reason')) return jsonOk(r.value);
  }
  const update: Record<string, unknown> = {};
  if (d.orgRole !== undefined) update['orgRole'] = d.orgRole;
  if (d.preset !== undefined) update['preset'] = d.preset;
  if (d.extraPermissions !== undefined) update['extraPermissions'] = d.extraPermissions;
  if (d.deniedPermissions !== undefined) update['deniedPermissions'] = d.deniedPermissions;
  if (d.reason !== undefined) update['reason'] = d.reason;
  if (Object.keys(update).length === 0) {
    const m = await getPrisma().organizationMember.findFirst({ where: { id: memberId, organizationId: orgId } });
    return m ? jsonOk({ id: m.id }) : jsonError('NOT_FOUND', 'Member not found', 404);
  }
  const r = await updateOrgMember(g.actor, orgId, memberId, update, request);
  return r.ok ? jsonOk(r.value) : err(r);
}

const revokeSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export async function handleGrantRevoke(request: Request, ctx?: Ctx): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const p = revokeSchema.safeParse(await body(request));
  if (!p.success) return jsonError('VALIDATION_ERROR', 'কারণ লিখুন', 422);
  const r = await revokeGrant(g.actor, await param(ctx, 'grantId'), p.data.reason, request);
  return r.ok ? jsonOk(r.value) : err(r);
}

export async function handleAuditEvents(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const url = new URL(request.url);
  const q = (k: string): string | undefined => url.searchParams.get(k)?.trim() || undefined;
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const pageSize = 50;
  const where: Prisma.AdminAuditEventWhereInput = {
    ...(q('action') ? { action: q('action')! } : {}),
    ...(q('targetType') ? { targetType: q('targetType')! } : {}),
    ...(q('organizationId') ? { organizationId: q('organizationId')! } : {}),
    ...(q('actorUserId') ? { actorUserId: q('actorUserId')! } : {}),
  };
  const prisma = getPrisma();
  const [items, total] = await Promise.all([
    prisma.adminAuditEvent.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.adminAuditEvent.count({ where }),
  ]);
  return jsonOk({ items, total, page, pageSize });
}

export async function handleOrgLookups(request: Request): Promise<Response> {
  const g = await guard(request);
  if (!g.ok) return g.response;
  const prisma = getPrisma();
  const [catalogCompanies, semenProviders] = await Promise.all([
    prisma.catalogMedicineCompany.findMany({ where: { isActive: true }, select: { id: true, name: true, organization: { select: { id: true } } }, orderBy: { name: 'asc' }, take: 1000 }),
    prisma.semenProvider.findMany({ where: { isActive: true }, select: { id: true, name: true, nameBn: true, organization: { select: { id: true } } }, orderBy: { name: 'asc' }, take: 500 }),
  ]);
  return jsonOk({
    catalogCompanies: catalogCompanies.map((c) => ({ id: c.id, name: c.name, linked: !!c.organization })),
    semenProviders: semenProviders.map((p) => ({ id: p.id, name: p.nameBn ?? p.name, linked: !!p.organization })),
  });
}
