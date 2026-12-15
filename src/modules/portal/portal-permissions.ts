/**
 * Portal permission model.
 *
 * `ORG_USER` is only the broad role. What a person may do inside a particular organisation comes from
 * `OrganizationMember` (orgRole defaults + extraPermissions − deniedPermissions), and what data they
 * may see comes from `DataAccessGrant`. A permission here never widens a data grant.
 */
import type { OrganizationType, OrgMemberRole } from '../../generated/prisma/index.js';

export const PORTAL_PERMISSIONS = [
  'dashboard.view',
  'usage.view',
  'usage.export',
  'members.manage',
  'cases.view',
  'cases.recommend',
  'registry.view',
  'portal.write',
  'support.ticket.view',
  'support.ticket.write',
] as const;

export type PortalPermission = (typeof PORTAL_PERMISSIONS)[number];

const ROLE_DEFAULTS: Record<OrgMemberRole, readonly PortalPermission[]> = {
  ORG_ADMIN: ['dashboard.view', 'usage.view', 'usage.export', 'members.manage', 'cases.view', 'cases.recommend', 'registry.view', 'portal.write', 'support.ticket.view', 'support.ticket.write'],
  ORG_ANALYST: ['dashboard.view', 'usage.view', 'cases.view', 'registry.view', 'support.ticket.view', 'support.ticket.write'],
  ORG_VIEWER: ['dashboard.view', 'usage.view', 'registry.view', 'support.ticket.view'],
};

/** Permissions an organisation type can never hold, whatever the member record says. */
const TYPE_FORBIDDEN: Record<OrganizationType, readonly PortalPermission[]> = {
  MEDICINE_COMPANY: ['cases.view', 'cases.recommend', 'registry.view'],
  SEMEN_COMPANY: ['cases.view', 'cases.recommend', 'registry.view'],
  REGULATOR: [],
  GOVT_AUTHORITY: ['cases.recommend'],
};

/** Permissions that need a fresh email OTP (step-up) before use. */
export const STEP_UP_PERMISSIONS: readonly PortalPermission[] = ['usage.export', 'members.manage', 'cases.view', 'cases.recommend'];

export type MemberPermissionInput = {
  orgType: OrganizationType;
  orgRole: OrgMemberRole;
  extraPermissions: readonly string[];
  deniedPermissions: readonly string[];
};

function isPortalPermission(v: string): v is PortalPermission {
  return (PORTAL_PERMISSIONS as readonly string[]).includes(v);
}

export function effectivePermissions(m: MemberPermissionInput): PortalPermission[] {
  const set = new Set<PortalPermission>(ROLE_DEFAULTS[m.orgRole]);
  for (const x of m.extraPermissions) if (isPortalPermission(x)) set.add(x);
  for (const x of m.deniedPermissions) if (isPortalPermission(x)) set.delete(x);
  for (const x of TYPE_FORBIDDEN[m.orgType]) set.delete(x);
  return [...set];
}

export function memberCan(m: MemberPermissionInput, permission: PortalPermission): boolean {
  return effectivePermissions(m).includes(permission);
}

export function needsStepUp(permission: PortalPermission): boolean {
  return STEP_UP_PERMISSIONS.includes(permission);
}
