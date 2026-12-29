/**
 * The single scoping helper for the semen company portal.
 *
 * Tenant isolation rule for this surface: an organisation id never comes from the request body, query string
 * or path — it comes from `PortalActor` (the session plus the live membership row). Every semen query in
 * `src/modules/portal/**` therefore takes a `SemenScope` built here, and the `own*` helpers are the only way
 * to turn a client-supplied id into a row. A foreign id is `null`, and every caller maps that to **404**, so a
 * company cannot even learn whether another company's bull/batch/link/issue exists.
 *
 * `semen-scope-guard.test.ts` fails the build if any other file in `src/modules/portal/` reaches the semen
 * models directly.
 *
 * A `null` from an `own*` helper is answered as 404, so the caller learns nothing. The difference between "no such
 * row" and "somebody else's row" is still recorded, in `PortalAccessEvent` under `semen:cross-tenant`, because a
 * run of those from one company is the only signal a super admin gets that somebody is probing ids.
 */
import { recordPortalAccess } from './portal-audit.js';
import type { PortalActor } from './portal-auth.service.js';
import type { OrganizationModule, OrganizationType, Prisma } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

export interface SemenFail { ok: false; status: number; code: string; message: string }

export const semenFail = (status: number, code: string, message: string): SemenFail => ({ ok: false, status, code, message });

export const semenNotFound = (what: string): SemenFail => semenFail(404, 'NOT_FOUND', `${what} খুঁজে পাওয়া যায়নি।`);

export interface SemenScope {
  organizationId: string;
  semenProviderId: string;
  /** User performing the action; `SYSTEM_ALERT_JOB` for background writers. Never from the client. */
  actorUserId: string;
  actorRole: string;
}

export type SemenScopeResult = { ok: true; scope: SemenScope } | SemenFail;

/**
 * Company-plane scope. Requires a `SEMEN_COMPANY` organisation that has been linked to a `SemenProvider` —
 * without that link there is no data the organisation is allowed to see at all.
 */
export function scopedSemen(actor: PortalActor): SemenScopeResult {
  const org = actor.organization;
  if (org.type !== ('SEMEN_COMPANY' satisfies OrganizationType)) {
    return semenFail(403, 'WRONG_ORG_TYPE', 'এই সুবিধাটি শুধু সিমেন কোম্পানির জন্য।');
  }
  if (!org.semenProviderId) {
    return semenFail(403, 'PROVIDER_NOT_LINKED', 'প্রতিষ্ঠানের সাথে কোনো সিমেন প্রোভাইডার যুক্ত নেই।');
  }
  return {
    ok: true,
    scope: {
      organizationId: org.id,
      semenProviderId: org.semenProviderId,
      actorUserId: actor.userId,
      actorRole: actor.orgRole,
    },
  };
}

/**
 * Admin-plane scope. The organisation id is an explicit admin target (the route is ADMIN-guarded), so it is
 * resolved from the `Organization` row rather than from a session.
 */
export async function scopedSemenAdmin(organizationId: string, actorUserId: string): Promise<SemenScopeResult> {
  const org = await getPrisma().organization.findUnique({
    where: { id: organizationId },
    select: { id: true, type: true, semenProviderId: true },
  });
  if (!org) return semenFail(404, 'NOT_FOUND', 'প্রতিষ্ঠান খুঁজে পাওয়া যায়নি।');
  if (org.type !== ('SEMEN_COMPANY' satisfies OrganizationType)) {
    return semenFail(422, 'WRONG_ORG_TYPE', 'প্রতিষ্ঠানটি সিমেন কোম্পানি নয়।');
  }
  if (!org.semenProviderId) return semenFail(422, 'PROVIDER_NOT_LINKED', 'প্রতিষ্ঠানের সাথে কোনো সিমেন প্রোভাইডার যুক্ত নেই।');
  return {
    ok: true,
    scope: { organizationId: org.id, semenProviderId: org.semenProviderId, actorUserId, actorRole: 'ADMIN' },
  };
}

/**
 * Where-clauses the list queries share. Keeping them here means a new list endpoint cannot forget the tenant
 * filter: it has nothing else to pass.
 */
export const bullWhere = (scope: SemenScope): { semenProviderId: string } => ({ semenProviderId: scope.semenProviderId });
export const batchWhere = (scope: SemenScope): { semenProviderId: string } => ({ semenProviderId: scope.semenProviderId });

/**
 * Module switch gate. `modules` is the super admin's disabled list from the actor; a module with no row is
 * enabled, which is what keeps every existing organisation working after the migration.
 */
export function moduleBlocked(
  disabled: readonly OrganizationModule[] | undefined,
  module: OrganizationModule,
): SemenFail | null {
  return disabled?.includes(module) ? semenFail(403, 'MODULE_DISABLED', 'এই মডিউলটি আপনার প্রতিষ্ঠানের জন্য বন্ধ আছে।') : null;
}

export interface BullRow {
  id: string;
  code: string;
  name: string | null;
  breedId: string | null;
  status: string;
  semenProviderId: string;
}

/** Dataset name for an id probe that landed on another organisation's row. */
export const CROSS_TENANT_DATASET = 'semen:cross-tenant';

type ForeignTable = 'semenBull' | 'semenBatch' | 'companyTechnicianLink' | 'stockIssue' | 'organizationMember' | 'semenServiceTemplate';

async function rowExists(table: ForeignTable, id: string): Promise<boolean> {
  const prisma = getPrisma();
  switch (table) {
    case 'semenBull':
      return (await prisma.semenBull.count({ where: { id } })) > 0;
    case 'semenBatch':
      return (await prisma.semenBatch.count({ where: { id } })) > 0;
    case 'companyTechnicianLink':
      return (await prisma.companyTechnicianLink.count({ where: { id } })) > 0;
    case 'stockIssue':
      return (await prisma.stockIssue.count({ where: { id } })) > 0;
    case 'organizationMember':
      return (await prisma.organizationMember.count({ where: { id } })) > 0;
    case 'semenServiceTemplate':
      return (await prisma.semenServiceTemplate.count({ where: { id } })) > 0;
  }
}

/**
 * Called when a scoped lookup missed — both by the `own*` helpers below and by any getter that scopes with a
 * `bullWhere(scope)` clause on a single id. If the row exists at all, the miss was a cross-tenant probe: the
 * response stays the same 404 (logging must not turn a blind probe into an oracle), and the attempt is written
 * under its own dataset so the super admin's isolation counter sees it without reading the whole access log.
 */
export async function noteMissedLookup(scope: SemenScope, table: ForeignTable, id: string): Promise<void> {
  if (!(await rowExists(table, id))) return;
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'DENIED',
    dataset: CROSS_TENANT_DATASET,
    filters: { table, id },
  });
}

export async function ownBull(scope: SemenScope, bullId: string): Promise<{ id: string; code: string; status: string } | null> {
  const bull = await getPrisma().semenBull.findFirst({
    where: { id: bullId, semenProviderId: scope.semenProviderId },
    select: { id: true, code: true, status: true },
  });
  if (bull) return bull;
  await noteMissedLookup(scope, 'semenBull', bullId);
  return null;
}

export async function ownBatch(
  scope: SemenScope,
  batchId: string,
): Promise<{ id: string; batchNo: string; bullId: string | null; status: string } | null> {
  const batch = await getPrisma().semenBatch.findFirst({
    where: { id: batchId, semenProviderId: scope.semenProviderId },
    select: { id: true, batchNo: true, bullId: true, status: true },
  });
  if (batch) return batch;
  await noteMissedLookup(scope, 'semenBatch', batchId);
  return null;
}

/**
 * A technician is reachable from a company only through an ACTIVE `CompanyTechnicianLink` for that same
 * organisation, and the technician's stock lot must belong to a batch of this company's provider.
 */
const linkSelect = {
  id: true,
  status: true,
  aiTechnicianId: true,
  internalCode: true,
  endedAt: true,
} as const;

export type OwnLinkRow = Prisma.CompanyTechnicianLinkGetPayload<{ select: typeof linkSelect }>;

export async function ownLink(scope: SemenScope, linkId: string): Promise<OwnLinkRow | null> {
  const link = await getPrisma().companyTechnicianLink.findFirst({
    where: { id: linkId, organizationId: scope.organizationId },
    select: linkSelect,
  });
  if (link) return link;
  await noteMissedLookup(scope, 'companyTechnicianLink', linkId);
  return null;
}

export async function activeLink(scope: SemenScope, linkId: string): Promise<OwnLinkRow | null> {
  const link = await ownLink(scope, linkId);
  return link && link.status === 'ACTIVE' && !link.endedAt ? link : null;
}

const issueSelect = {
  id: true,
  status: true,
  linkId: true,
  batchId: true,
  quantityIssued: true,
  quantityConfirmed: true,
  issuedAt: true,
} as const;

export type OwnIssueRow = Prisma.StockIssueGetPayload<{ select: typeof issueSelect }>;

export async function ownIssue(scope: SemenScope, issueId: string): Promise<OwnIssueRow | null> {
  const issue = await getPrisma().stockIssue.findFirst({
    where: { id: issueId, organizationId: scope.organizationId },
    select: issueSelect,
  });
  if (issue) return issue;
  await noteMissedLookup(scope, 'stockIssue', issueId);
  return null;
}

const stockRowSelect = { id: true, batchId: true, balance: true } as const;

export type OwnStockRow = Prisma.CompanyBatchStockGetPayload<{ select: typeof stockRowSelect }>;

/** Central-stock row for one batch, created lazily at zero so the first movement has a row to lock. */
export async function ownStockRow(scope: SemenScope, batchId: string): Promise<OwnStockRow | null> {
  return getPrisma().companyBatchStock.findFirst({
    where: { organizationId: scope.organizationId, batchId },
    select: stockRowSelect,
  });
}

const memberSelect = {
  id: true,
  userId: true,
  orgRole: true,
  preset: true,
  extraPermissions: true,
  deniedPermissions: true,
  isActive: true,
  acceptedAt: true,
  lastLoginAt: true,
} as const;

export type OwnMemberRow = Prisma.OrganizationMemberGetPayload<{ select: typeof memberSelect }>;

/** A member of this organisation, or null. Another organisation's member id is indistinguishable from a typo. */
export async function ownMember(scope: SemenScope, memberId: string): Promise<OwnMemberRow | null> {
  const member = await getPrisma().organizationMember.findFirst({
    where: { id: memberId, organizationId: scope.organizationId },
    select: memberSelect,
  });
  if (member) return member;
  await noteMissedLookup(scope, 'organizationMember', memberId);
  return null;
}

const orgConfigSelect = {
  id: true,
  type: true,
  status: true,
  nameBn: true,
  nameEn: true,
  shortName: true,
  maxMembers: true,
  permissionCeiling: true,
  verifiedAt: true,
  moduleFlags: { select: { module: true, enabled: true } },
} as const;

export type OwnOrgConfig = Prisma.OrganizationGetPayload<{ select: typeof orgConfigSelect }>;

/** The organisation row fields the portal is allowed to read about its own configuration. */
export async function ownOrgConfig(scope: SemenScope): Promise<OwnOrgConfig | null> {
  return getPrisma().organization.findUnique({
    where: { id: scope.organizationId },
    select: orgConfigSelect,
  });
}
