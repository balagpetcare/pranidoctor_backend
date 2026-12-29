/**
 * Portal permission model.
 *
 * `ORG_USER` is only the broad role. What a person may do inside a particular organisation comes from
 * `OrganizationMember` (orgRole defaults + extraPermissions − deniedPermissions), what data they may see comes
 * from `DataAccessGrant`, and what the organisation is allowed to offer at all comes from the super admin's
 * `Organization.permissionCeiling`. A permission here never widens a data grant, and the ceiling always wins.
 *
 * Presets are UI names for "orgRole + a fixed permission set". They are expanded at write time by
 * `applyPreset()` and stored on the member, so `effectivePermissions()` stays the single authority: a stale or
 * hand-edited preset can never widen access on its own.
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
  // Semen company portal (company-owned bulls, batches, central stock, field technicians, live usage).
  'semen.bulls.view',
  'semen.bulls.edit',
  'semen.batches.manage',
  'semen.stock.view',
  'semen.stock.manage',
  'semen.dispatch',
  'semen.technicians.view',
  'semen.technicians.manage',
  'semen.usage.view',
  'semen.alerts.view',
] as const;

export type PortalPermission = (typeof PORTAL_PERMISSIONS)[number];

/** Every permission that only exists for a semen company. */
export const SEMEN_PERMISSIONS: readonly PortalPermission[] = [
  'semen.bulls.view',
  'semen.bulls.edit',
  'semen.batches.manage',
  'semen.stock.view',
  'semen.stock.manage',
  'semen.dispatch',
  'semen.technicians.view',
  'semen.technicians.manage',
  'semen.usage.view',
  'semen.alerts.view',
];

const ROLE_DEFAULTS: Record<OrgMemberRole, readonly PortalPermission[]> = {
  // The organisation owner preset is "all": an ORG_ADMIN always holds every semen permission its org type allows.
  ORG_ADMIN: [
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
    ...SEMEN_PERMISSIONS,
  ],
  ORG_ANALYST: ['dashboard.view', 'usage.view', 'cases.view', 'registry.view', 'support.ticket.view', 'support.ticket.write'],
  ORG_VIEWER: ['dashboard.view', 'usage.view', 'registry.view', 'support.ticket.view'],
};

/** Permissions an organisation type can never hold, whatever the member record says. */
const TYPE_FORBIDDEN: Record<OrganizationType, readonly PortalPermission[]> = {
  MEDICINE_COMPANY: ['cases.view', 'cases.recommend', 'registry.view', ...SEMEN_PERMISSIONS],
  SEMEN_COMPANY: ['cases.view', 'cases.recommend', 'registry.view'],
  REGULATOR: [...SEMEN_PERMISSIONS],
  GOVT_AUTHORITY: ['cases.recommend', ...SEMEN_PERMISSIONS],
};

/**
 * The per-type refusal list, read-only. The admin access editor needs it to grey out what this organisation type can
 * never hold, and the write path needs it to refuse a request before it stores an impossible grant.
 */
export function forbiddenForType(orgType: OrganizationType): readonly PortalPermission[] {
  return TYPE_FORBIDDEN[orgType];
}

/** Every permission an organisation of this type may actually assign (the complement of `forbiddenForType`). */
export function assignableForType(orgType: OrganizationType): PortalPermission[] {
  const forbidden = new Set<string>(TYPE_FORBIDDEN[orgType]);
  return PORTAL_PERMISSIONS.filter((p) => !forbidden.has(p));
}

/** Permissions that need a fresh email OTP (step-up) before use. */
export const STEP_UP_PERMISSIONS: readonly PortalPermission[] = [
  'usage.export',
  'members.manage',
  'cases.view',
  'cases.recommend',
  'semen.technicians.manage',
];

export type MemberPermissionInput = {
  orgType: OrganizationType;
  orgRole: OrgMemberRole;
  extraPermissions: readonly string[];
  deniedPermissions: readonly string[];
  /**
   * Super-admin ceiling for the organisation. Empty or undefined means "no ceiling" (existing behaviour);
   * a non-empty list means only those permissions can ever be effective for any member of that organisation.
   */
  ceiling?: readonly string[];
};

/** Named presets offered by the portal and admin UI. `denied` keeps the preset exact within the semen domain. */
export const ORG_PRESETS = {
  OWNER: { labelBn: 'মালিক', labelEn: 'Owner', orgRole: 'ORG_ADMIN', permissions: ['*'] },
  STORE_MANAGER: {
    labelBn: 'স্টোর ম্যানেজার',
    labelEn: 'Store manager',
    orgRole: 'ORG_ANALYST',
    permissions: ['semen.bulls.view', 'semen.batches.manage', 'semen.stock.view', 'semen.stock.manage', 'semen.dispatch', 'semen.alerts.view'],
  },
  FIELD_SUPERVISOR: {
    labelBn: 'ফিল্ড সুপারভাইজার',
    labelEn: 'Field supervisor',
    orgRole: 'ORG_ANALYST',
    permissions: ['semen.technicians.view', 'semen.technicians.manage', 'semen.stock.view', 'semen.usage.view', 'semen.alerts.view'],
  },
  DATA_ENTRY: {
    labelBn: 'ডেটা এন্ট্রি',
    labelEn: 'Data entry',
    orgRole: 'ORG_ANALYST',
    permissions: ['semen.bulls.view', 'semen.bulls.edit', 'semen.batches.manage'],
  },
  VIEWER: {
    labelBn: 'দর্শক',
    labelEn: 'Viewer',
    orgRole: 'ORG_VIEWER',
    permissions: ['semen.bulls.view', 'semen.stock.view', 'semen.usage.view'],
  },
} as const satisfies Record<
  string,
  { labelBn: string; labelEn: string; orgRole: OrgMemberRole; permissions: readonly (PortalPermission | '*')[] }
>;

export type OrgPreset = keyof typeof ORG_PRESETS;

const PRESET_KEYS = Object.keys(ORG_PRESETS) as OrgPreset[];

function isPortalPermission(v: string): v is PortalPermission {
  return (PORTAL_PERMISSIONS as readonly string[]).includes(v);
}

export function isPreset(v: string): v is OrgPreset {
  return (PRESET_KEYS as readonly string[]).includes(v);
}

/**
 * Turns a preset into the member columns it implies. The preset's permissions become `extraPermissions`;
 * every semen permission the preset does not include becomes `deniedPermissions`, so the preset is exact
 * inside the semen domain while other domains keep their orgRole defaults.
 */
export function applyPreset(preset: OrgPreset): {
  preset: OrgPreset;
  orgRole: OrgMemberRole;
  extraPermissions: PortalPermission[];
  deniedPermissions: PortalPermission[];
} {
  const spec = ORG_PRESETS[preset];
  const named = spec.permissions as readonly string[];
  const granted = named.includes('*') ? [...SEMEN_PERMISSIONS] : SEMEN_PERMISSIONS.filter((p) => named.includes(p));
  const denied = SEMEN_PERMISSIONS.filter((p) => !granted.includes(p));
  return { preset, orgRole: spec.orgRole, extraPermissions: granted, deniedPermissions: denied };
}

export function effectivePermissions(m: MemberPermissionInput): PortalPermission[] {
  const set = new Set<PortalPermission>(ROLE_DEFAULTS[m.orgRole]);
  for (const x of m.extraPermissions) if (isPortalPermission(x)) set.add(x);
  for (const x of m.deniedPermissions) if (isPortalPermission(x)) set.delete(x);
  for (const x of TYPE_FORBIDDEN[m.orgType]) set.delete(x);
  // The super admin's ceiling is last: nothing above it can be widened back by a member record.
  if (m.ceiling && m.ceiling.length > 0) {
    const allowed = new Set(m.ceiling);
    for (const p of [...set]) if (!allowed.has(p)) set.delete(p);
  }
  return [...set];
}

export function memberCan(m: MemberPermissionInput, permission: PortalPermission): boolean {
  return effectivePermissions(m).includes(permission);
}

export function needsStepUp(permission: PortalPermission): boolean {
  return STEP_UP_PERMISSIONS.includes(permission);
}

/** Preset metadata for UI lists, in a stable order. */
export function listPresets(): { key: OrgPreset; labelBn: string; labelEn: string }[] {
  return PRESET_KEYS.map((key) => ({ key, labelBn: ORG_PRESETS[key].labelBn, labelEn: ORG_PRESETS[key].labelEn }));
}
