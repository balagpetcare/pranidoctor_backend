import type { Request, Response, NextFunction } from 'express';
import type { UserRole, UserStatus } from '../../generated/prisma/index.js';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors/http.errors.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { authenticateMobileCustomer } from '../auth/mobile-express.middleware.js';

/**
 * Same population as `requirePartnerUser` (partner-auth/partner-guard.ts): a partner applicant starts as a
 * CUSTOMER and only gets a partner role after admin approval, so CUSTOMER must be allowed here too.
 */
export const PARTNER_ONBOARDING_ROLES: readonly UserRole[] = ['CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER'];

export function isPartnerOnboardingUser(user: { role: UserRole; status: UserStatus } | null): boolean {
  return !!user && user.status === 'ACTIVE' && PARTNER_ONBOARDING_ROLES.includes(user.role);
}

export async function authenticateMobilePartner(req: Request, res: Response, next: NextFunction): Promise<void> {
  await authenticateMobileCustomer(req, res, async (error?: unknown) => {
    if (error) return next(error);
    try {
      if (!req.user?.id) throw new UnauthorizedError();
      const user = await getPrisma().user.findUnique({ where: { id: req.user.id }, select: { role: true, status: true } });
      if (!isPartnerOnboardingUser(user)) {
        throw new ForbiddenError('PARTNER_AUTH_REQUIRED', 'Partner authentication required');
      }
      next();
    } catch (caught) {
      next(caught);
    }
  });
}
