/**
 * Pure logic for Super Admin bootstrap — no I/O, fully testable.
 *
 * Security invariants:
 *  - Refuses when a SUPER_ADMIN (or the email/phone) already exists.
 *  - Never returns or logs password or passwordHash.
 *  - Bcrypt cost 12 matches panel login (`bcrypt.compare` in admin auth).
 */
import bcrypt from 'bcryptjs';

import { UserRole, UserStatus } from '../src/generated/prisma/index.js';
import { emailSchema, bdPhoneSchema } from '../src/shared/validation/common.schemas.js';

/** Bcrypt cost — must match admin login compare path. */
export const BCRYPT_COST = 12;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export interface BootstrapInput {
  email: string;
  phone?: string | null;
  displayName: string;
  password: string;
}

export interface BootstrapResult {
  id: string;
  email: string;
}

/** Minimal Prisma surface used — keeps tests framework-free. */
export interface AdminStore {
  user: {
    findFirst(args: unknown): Promise<{ id: string; email: string } | null>;
    findUnique(args: unknown): Promise<{ id: string } | null>;
    create(args: unknown): Promise<{ id: string; email: string }>;
  };
  adminProfile: {
    create(args: unknown): Promise<unknown>;
  };
  $transaction<T>(fn: (tx: AdminStore) => Promise<T>): Promise<T>;
}

export function validatePassword(password: string): void {
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    throw new Error(`Password must be ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`);
  }
}

export function validateEmail(email: string): string {
  const parsed = emailSchema.safeParse(email.trim().toLowerCase());
  if (!parsed.success) throw new Error('Invalid email address.');
  return parsed.data;
}

export function validatePhone(phone: string | null | undefined): string | null {
  if (!phone || !phone.trim()) return null;
  const parsed = bdPhoneSchema.safeParse(phone.trim());
  if (!parsed.success) throw new Error('Invalid Bangladesh mobile number.');
  return parsed.data;
}

/**
 * Create the super admin inside a transaction after checking for existing
 * SUPER_ADMIN and email/phone collisions. Throws — never overwrites.
 */
export async function createSuperAdmin(
  prisma: AdminStore,
  input: BootstrapInput,
): Promise<BootstrapResult> {
  const email = validateEmail(input.email);
  const phone = validatePhone(input.phone);
  validatePassword(input.password);

  const passwordHash = bcrypt.hashSync(input.password, BCRYPT_COST);

  return prisma.$transaction(async (tx) => {
    const existingSuper = await tx.user.findFirst({
      where: { role: UserRole.SUPER_ADMIN },
      select: { id: true, email: true },
    });
    if (existingSuper) {
      throw new Error(
        'A Super Admin already exists. Bootstrap refused — existing credentials are never overwritten. ' +
          'To regain access, use password recovery for that account or contact the platform owner.',
      );
    }

    const emailTaken = await tx.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (emailTaken) {
      throw new Error(`Email ${email} is already registered. Bootstrap aborted — no changes made.`);
    }

    if (phone) {
      const phoneTaken = await tx.user.findFirst({
        where: { phone },
        select: { id: true },
      });
      if (phoneTaken) {
        throw new Error('That mobile number is already registered. Bootstrap aborted.');
      }
    }

    const user = await tx.user.create({
      data: {
        email,
        phone,
        passwordHash,
        role: UserRole.SUPER_ADMIN,
        status: UserStatus.ACTIVE,
      },
      select: { id: true, email: true },
    });

    await tx.adminProfile.create({
      data: { userId: user.id, displayName: input.displayName },
    });

    return { id: user.id, email: user.email };
  });
}
