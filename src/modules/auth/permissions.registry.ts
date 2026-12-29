/**
 * Phase 1 permissions-registry — admin capability matrix (single source of truth).
 *
 * Doctor panel: route guards use `requireDoctor` + `UserStatus.ACTIVE` + `ProviderStatus.ACTIVE`
 * on `DoctorProfile` (see legacy `doctor-auth/guard.ts`).
 *
 * Technician panel: `requireTechnician` + active `AiTechnicianProfile` with `ProviderStatus.ACTIVE`
 * (see legacy `technician-auth/guard.ts` and login route).
 */
import { AuthAuditAction, UserRole } from '../../generated/prisma/index.js';
import { compatAuthJsonError } from './i18n/compat-error.js';
import type { NextResponse } from '../../compat/next-server.js';

import { recordAuthAuditFireAndForget } from './auth-audit.service.js';
import { AUTH_CHANNELS } from './identity-core.js';

/** Matches legacy `AdminPanelActor` in panel-classify.ts. */
export type AdminPanelActor = {
  id: string;
  email: string;
  displayName: string | null;
  role: UserRole;
};

export type ServiceInstanceAdminCapability =
  | 'serviceInstance.view'
  | 'serviceInstance.review'
  | 'serviceInstance.publish'
  | 'analytics.view'
  | 'analytics.export'
  // Support workspace (/admin/support). Staff accounts and permanent suspension stay with ADMIN.
  | 'support.ticket.view'
  | 'support.ticket.write'
  | 'support.account.view'
  | 'support.account.lock'
  | 'support.account.suspend'
  // Public website showcase (/admin/website-showcase): what gets rendered publicly.
  | 'showcase.view'
  | 'showcase.publish'
  // বইঘর book library (/admin/books).
  | 'books.view'
  | 'books.manage'
  | 'books.publish'
  | 'books.finance';

const ROLE_MATRIX: Record<
  UserRole,
  Partial<Record<ServiceInstanceAdminCapability, true>> | undefined
> = {
  // Health workers get no admin-panel capabilities (deny by default).
  [UserRole.HEALTH_WORKER]: undefined,
  [UserRole.SUPER_ADMIN]: {
    'serviceInstance.view': true,
    'serviceInstance.review': true,
    'serviceInstance.publish': true,
    'analytics.view': true,
    'analytics.export': true,
    'support.ticket.view': true,
    'support.ticket.write': true,
    'support.account.view': true,
    'support.account.lock': true,
    'support.account.suspend': true,
    'showcase.view': true,
    'showcase.publish': true,
    'books.view': true,
    'books.manage': true,
    'books.publish': true,
    'books.finance': true,
  },
  [UserRole.ADMIN]: {
    'books.view': true,
    'books.manage': true,
    'books.publish': true,
    'books.finance': true,
    'serviceInstance.view': true,
    'serviceInstance.review': true,
    'analytics.view': true,
    'analytics.export': true,
    'support.ticket.view': true,
    'support.ticket.write': true,
    'support.account.view': true,
    'support.account.lock': true,
    'support.account.suspend': true,
    'showcase.view': true,
    'showcase.publish': true,
  },
  [UserRole.SUPPORT]: {
    'books.view': true,
    'serviceInstance.view': true,
    'analytics.view': true,
    'support.ticket.view': true,
    'support.ticket.write': true,
    'support.account.view': true,
    'support.account.lock': true,
    'showcase.view': true,
  },
  [UserRole.CUSTOMER]: undefined,
  [UserRole.DOCTOR]: undefined,
  [UserRole.AI_TECHNICIAN]: undefined,
  // External organisation users never get admin-panel capabilities; they use /portal permissions.
  [UserRole.ORG_USER]: undefined,
};

export function adminCan(
  actor: AdminPanelActor,
  capability: ServiceInstanceAdminCapability,
): boolean {
  return !!ROLE_MATRIX[actor.role]?.[capability];
}

export function assertAdminCan(
  actor: AdminPanelActor,
  capability: ServiceInstanceAdminCapability,
  request?: Request,
): NextResponse | null {
  if (!adminCan(actor, capability)) {
    recordAuthAuditFireAndForget({
      action: AuthAuditAction.PERMISSION_DENIED,
      channel: AUTH_CHANNELS.adminPanel,
      userId: actor.id,
      role: actor.role,
      metadata: { capability },
    });
    const req = request ?? new Request('http://localhost/api/admin');
    return compatAuthJsonError(req, 'FORBIDDEN', 403, {
      messageKey: 'PERMISSION_DENIED',
      details: { capability },
    });
  }
  return null;
}

/** Exported for tests and documentation. */
export function getAdminCapabilityMatrix(): Readonly<
  Record<UserRole, Partial<Record<ServiceInstanceAdminCapability, true>> | undefined>
> {
  return ROLE_MATRIX;
}
