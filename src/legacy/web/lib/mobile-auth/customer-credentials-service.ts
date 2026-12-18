import bcrypt from "bcryptjs";

import { UserRole, UserStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isUniqueConstraintError } from "../../../../shared/database/prisma-errors.js";

import { CRED_MSG } from "./customer-credentials-messages.js";
import { normalizeBdMobilePhone } from "./phone.js";

const INTERNAL_REGISTER_DOMAIN = "@mobile-register.pranidoctor.internal";

export type CredentialFailure = {
  ok: false;
  httpStatus: number;
  code: string;
  message: string;
};

export type CredentialSuccess = { ok: true; userId: string };


function isReservedInternalEmail(email: string): boolean {
  const e = email.toLowerCase();
  return (
    e.endsWith("@mobile-otp.pranidoctor.internal") ||
    e.endsWith(INTERNAL_REGISTER_DOMAIN)
  );
}

export async function registerCustomerWithPassword(params: {
  name: string;
  rawMobile: string | null | undefined;
  rawEmail: string | null | undefined;
  password: string;
}): Promise<CredentialSuccess | CredentialFailure> {
  const name = params.name.trim();
  if (name.length < 1) {
    return {
      ok: false,
      httpStatus: 422,
      code: "VALIDATION_ERROR",
      message: CRED_MSG.validationName,
    };
  }

  const rawMobile = params.rawMobile?.trim() ?? "";
  const normalizedPhone = rawMobile ? normalizeBdMobilePhone(rawMobile) : null;
  if (rawMobile && !normalizedPhone) {
    return {
      ok: false,
      httpStatus: 422,
      code: "VALIDATION_ERROR",
      message: CRED_MSG.validationPhone,
    };
  }

  if (params.password.length < 8) {
    return {
      ok: false,
      httpStatus: 422,
      code: "VALIDATION_ERROR",
      message: CRED_MSG.validationPassword,
    };
  }

  let emailToStore: string | null;
  const trimmedEmail = params.rawEmail?.trim() ?? "";
  if (trimmedEmail.length > 0) {
    const lower = trimmedEmail.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) {
      return { ok: false, httpStatus: 422, code: "VALIDATION_ERROR", message: CRED_MSG.validationEmail };
    }
    if (isReservedInternalEmail(lower)) {
      return { ok: false, httpStatus: 422, code: "VALIDATION_ERROR", message: CRED_MSG.validationEmail };
    }
    emailToStore = lower;
  } else {
    emailToStore = null;
  }

  if (!emailToStore && !normalizedPhone) {
    return {
      ok: false,
      httpStatus: 422,
      code: "VALIDATION_ERROR",
      message: CRED_MSG.validationIdentifier,
    };
  }

  // The deployed User.email column can still be NOT NULL. Reserve the existing
  // internal registration domain for phone-only accounts and never expose it.
  const storedEmail = emailToStore ??
    (normalizedPhone ? `${normalizedPhone}${INTERNAL_REGISTER_DOMAIN}` : null);

  const existingPhone = normalizedPhone ? await prisma.user.findFirst({
    where: { phone: normalizedPhone },
    select: { id: true },
  }) : null;
  if (existingPhone) {
    return {
      ok: false,
      httpStatus: 409,
      code: "DUPLICATE_PHONE",
      message: CRED_MSG.duplicatePhone,
    };
  }

  const existingEmail = storedEmail ? await prisma.user.findFirst({
    where: { email: storedEmail },
    select: { id: true },
  }) : null;
  if (existingEmail) {
    return {
      ok: false,
      httpStatus: 409,
      code: emailToStore ? "DUPLICATE_EMAIL" : "DUPLICATE_PHONE",
      message: emailToStore ? CRED_MSG.duplicateEmail : CRED_MSG.duplicatePhone,
    };
  }

  const passwordHash = await bcrypt.hash(params.password, 10);

  try {
    const created = await prisma.user.create({
      data: {
        email: storedEmail,
        phone: normalizedPhone,
        passwordHash,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        customerProfile: {
          create: {
            displayName: name,
          },
        },
      },
    });
    return { ok: true, userId: created.id };
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      // Adapter versions expose constraint metadata differently. Recheck the
      // submitted identifiers after the database resolves the unique race.
      if (normalizedPhone && await prisma.user.findFirst({
        where: { phone: normalizedPhone }, select: { id: true },
      })) {
        return {
          ok: false,
          httpStatus: 409,
          code: "DUPLICATE_PHONE",
          message: CRED_MSG.duplicatePhone,
        };
      }
      if (emailToStore && await prisma.user.findFirst({
        where: { email: emailToStore }, select: { id: true },
      })) {
        return {
          ok: false,
          httpStatus: 409,
          code: "DUPLICATE_EMAIL",
          message: CRED_MSG.duplicateEmail,
        };
      }
    }
    console.error("[mobile-auth] registration failed");
    return {
      ok: false,
      httpStatus: 500,
      code: "SIGNUP_FAILED",
      message: CRED_MSG.signupFailed,
    };
  }
}

export async function loginCustomerWithPassword(params: {
  rawIdentifier: string;
  password: string;
}): Promise<CredentialSuccess | CredentialFailure> {
  const idRaw = params.rawIdentifier.trim();
  if (!idRaw || params.password.length < 1) {
    return {
      ok: false,
      httpStatus: 422,
      code: "VALIDATION_ERROR",
      message: CRED_MSG.wrongIdentifierOrPassword,
    };
  }

  let user = null as Awaited<
    ReturnType<
      typeof prisma.user.findFirst<{ include: { customerProfile: true } }>
    >
  >;

  if (idRaw.includes("@")) {
    const email = idRaw.toLowerCase();
    user = await prisma.user.findFirst({
      where: { email },
      include: { customerProfile: true },
    });
  } else {
    const normalizedPhone = normalizeBdMobilePhone(idRaw);
    if (!normalizedPhone) {
      return {
        ok: false,
        httpStatus: 401,
        code: "INVALID_CREDENTIALS",
        message: CRED_MSG.wrongIdentifierOrPassword,
      };
    }
    user = await prisma.user.findFirst({
      where: { phone: normalizedPhone },
      include: { customerProfile: true },
    });
  }

  if (
    !user ||
    user.role !== UserRole.CUSTOMER ||
    user.status !== UserStatus.ACTIVE ||
    !user.customerProfile
  ) {
    return {
      ok: false,
      httpStatus: 401,
      code: "INVALID_CREDENTIALS",
      message: CRED_MSG.wrongIdentifierOrPassword,
    };
  }

  const ok = await bcrypt.compare(params.password, user.passwordHash);
  if (!ok) {
    return {
      ok: false,
      httpStatus: 401,
      code: "INVALID_CREDENTIALS",
      message: CRED_MSG.wrongIdentifierOrPassword,
    };
  }

  return { ok: true, userId: user.id };
}

export function serializeAuthUser(user: {
  id: string;
  email: string | null;
  phone: string | null;
  customerProfile: { displayName: string };
}): {
  id: string;
  name: string;
  mobile: string;
  email: string | null;
  role: "CUSTOMER";
} {
  const e = user.email?.toLowerCase() ?? "";
  const hideEmail =
    !user.email ||
    e.endsWith("@mobile-otp.pranidoctor.internal") ||
    e.endsWith(INTERNAL_REGISTER_DOMAIN);
  return {
    id: user.id,
    name: user.customerProfile.displayName,
    mobile: user.phone ?? "",
    email: hideEmail ? null : user.email,
    role: "CUSTOMER",
  };
}
