import bcrypt from 'bcryptjs';
import { Prisma, SessionStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { isUniqueConstraintError } from '../../shared/database/prisma-errors.js';

import { getAreaCatalogService } from '../area/area-catalog.service.js';
import { recordAuthAuditFireAndForget } from '../auth/auth-audit.service.js';

import {
  customerAddressJsonSchema,
  isProfileComplete,
  patchAddressBodySchema,
  patchFullAddressBodySchema,
  patchLocationBodySchema,
  readAreaLabel,
  type CustomerAddressJson,
} from './customer-address.schema.js';
import { getCustomerProfileService, type MobileMeDto } from './customer-profile.service.js';

export type PatchMobileMeInput = {
  name?: string;
  email?: string;
  mobile?: string;
  currentPassword?: string;
  area?: string;
  locale?: 'bn-BD' | 'en-US';
  address?: {
    divisionId?: string;
    districtId?: string;
    upazilaId?: string;
    unionId?: string;
    villageId?: string;
    villageName?: string;
    line1?: string;
    postalCode?: string;
  };
  /** Full address (house/road details, postal code). Separate from the area hierarchy. */
  fullAddress?: {
    line1?: string;
    postalCode?: string;
  };
  /** Live GPS position captured on the device. */
  location?: {
    latitude: number;
    longitude: number;
  };
};

export type PatchMobileMeResult =
  | { ok: true; data: MobileMeDto; reauthenticationRequired?: boolean }
  | { ok: false; httpStatus: number; code: string; details?: unknown };

export class CustomerAddressService {
  readonly name = 'CustomerAddressService';

  async patchMobileMe(userId: string, input: PatchMobileMeInput): Promise<PatchMobileMeResult> {
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { customerProfile: true },
    });

    if (!user?.customerProfile) {
      return { ok: false, httpStatus: 404, code: 'CUSTOMER_PROFILE_MISSING' };
    }

    const credentialChange = input.mobile !== undefined || input.email !== undefined;
    if (credentialChange && (!input.currentPassword || !user.passwordHash ||
      !(await bcrypt.compare(input.currentPassword, user.passwordHash)))) {
      return { ok: false, httpStatus: 401, code: 'INVALID_CREDENTIALS' };
    }
    if (input.mobile !== undefined) {
      const phone = input.mobile.trim();
      const { normalizeBdMobilePhone } = await import('../auth/phone.js');
      const normalizedPhone = normalizeBdMobilePhone(phone);
      if (!normalizedPhone) return { ok: false, httpStatus: 422, code: 'VALIDATION_ERROR' };
      const clash = await prisma.user.findFirst({
        where: { phone: normalizedPhone, NOT: { id: user.id } }, select: { id: true },
      });
      if (clash) return { ok: false, httpStatus: 409, code: 'DUPLICATE_PHONE' };
      input = { ...input, mobile: normalizedPhone };
    }

    if (input.email !== undefined) {
      const email = input.email.trim().toLowerCase();
      if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        email.endsWith('@mobile-otp.pranidoctor.internal') ||
        email.endsWith('@mobile-register.pranidoctor.internal')) {
        return { ok: false, httpStatus: 422, code: 'VALIDATION_ERROR' };
      }
      input = { ...input, email };
      const clash = await prisma.user.findFirst({
        where: { email, NOT: { id: user.id } },
        select: { id: true },
      });
      if (clash) {
        return { ok: false, httpStatus: 409, code: 'EMAIL_IN_USE' };
      }
    }

    const existingJson =
      user.customerProfile.addressJson &&
      typeof user.customerProfile.addressJson === 'object' &&
      !Array.isArray(user.customerProfile.addressJson)
        ? (user.customerProfile.addressJson as Record<string, unknown>)
        : {};

    let nextAddress: CustomerAddressJson | undefined;
    let primaryVillageId: string | undefined | null;
    let primaryVillageName: string | undefined | null;
    let locationData:
      | { latitude: number; longitude: number; locationCapturedAt: Date }
      | undefined;

    if (input.area !== undefined) {
      nextAddress = customerAddressJsonSchema.parse({
        ...existingJson,
        areaLabel: input.area,
      });
    }

    if (input.address !== undefined) {
      const parsedAddr = patchAddressBodySchema.safeParse(input.address);
      if (!parsedAddr.success) {
        return {
          ok: false,
          httpStatus: 422,
          code: 'VALIDATION_ERROR',
          details: parsedAddr.error.flatten(),
        };
      }

      const catalog = getAreaCatalogService();
      const hierarchyInput: {
        divisionId?: string;
        districtId?: string;
        upazilaId?: string;
        unionId?: string;
        villageId?: string;
      } = {};
      const d = parsedAddr.data;
      if (d.divisionId) hierarchyInput.divisionId = d.divisionId;
      if (d.districtId) hierarchyInput.districtId = d.districtId;
      if (d.upazilaId) hierarchyInput.upazilaId = d.upazilaId;
      if (d.unionId) hierarchyInput.unionId = d.unionId;
      if (d.villageId) hierarchyInput.villageId = d.villageId;

      const resolved = await catalog.validateAndResolveHierarchy(hierarchyInput);
      if (!resolved.ok) {
        return { ok: false, httpStatus: 422, code: resolved.code };
      }

      const customVillageName = parsedAddr.data.villageName?.trim();
      const hierarchyParts = [
        resolved.resolved.villageNameBn,
        resolved.resolved.unionNameBn,
        resolved.resolved.upazilaNameBn,
      ].filter((part): part is string => typeof part === 'string' && part.length > 0);
      const hierarchyJoined = hierarchyParts.join(', ');
      const hierarchyAreaLabel =
        resolved.resolved.areaLabel ??
        (hierarchyJoined.length > 0 ? hierarchyJoined : undefined);

      // A typed village replaces any previously chosen catalog village.
      const staleVillage: Record<string, unknown> = { ...existingJson };
      if (customVillageName && !d.villageId) {
        delete staleVillage.villageId;
        delete staleVillage.villageNameBn;
        delete staleVillage.villageNameEn;
      }

      nextAddress = customerAddressJsonSchema.parse({
        ...staleVillage,
        ...(nextAddress ?? {}),
        ...resolved.resolved,
        ...(customVillageName
          ? { villageNameBn: customVillageName, areaLabel: customVillageName }
          : {}),
        areaLabel:
          customVillageName ??
          hierarchyAreaLabel ??
          readAreaLabel(existingJson) ??
          undefined,
        line1: parsedAddr.data.line1 ?? (existingJson.line1 as string | undefined),
        postalCode:
          parsedAddr.data.postalCode ?? (existingJson.postalCode as string | undefined),
      });

      if (resolved.resolved.villageId) {
        primaryVillageId = resolved.resolved.villageId;
        primaryVillageName = null;
      } else if (customVillageName) {
        primaryVillageId = null;
        primaryVillageName = customVillageName;
      }
    }

    if (input.fullAddress !== undefined) {
      const parsedFull = patchFullAddressBodySchema.safeParse(input.fullAddress);
      if (!parsedFull.success) {
        return {
          ok: false,
          httpStatus: 422,
          code: 'VALIDATION_ERROR',
          details: parsedFull.error.flatten(),
        };
      }
      nextAddress = customerAddressJsonSchema.parse({
        ...existingJson,
        ...(nextAddress ?? {}),
        ...(parsedFull.data.line1 !== undefined ? { line1: parsedFull.data.line1 } : {}),
        ...(parsedFull.data.postalCode !== undefined
          ? { postalCode: parsedFull.data.postalCode }
          : {}),
      });
    }

    if (input.location !== undefined) {
      const parsedLoc = patchLocationBodySchema.safeParse(input.location);
      if (!parsedLoc.success) {
        return {
          ok: false,
          httpStatus: 422,
          code: 'VALIDATION_ERROR',
          details: parsedLoc.error.flatten(),
        };
      }
      locationData = {
        latitude: parsedLoc.data.latitude,
        longitude: parsedLoc.data.longitude,
        locationCapturedAt: new Date(),
      };
    }

    const profileCompletedAt =
      isProfileComplete({
        displayName: input.name ?? user.customerProfile.displayName,
        addressJson: nextAddress ?? user.customerProfile.addressJson,
        primaryVillageId:
          primaryVillageId !== undefined
            ? primaryVillageId
            : user.customerProfile.primaryVillageId,
      })
        ? user.customerProfile.profileCompletedAt ?? new Date()
        : user.customerProfile.profileCompletedAt;

    try {
    await prisma.$transaction(async (tx) => {
      if (input.mobile !== undefined) {
        await tx.user.update({ where: { id: user.id }, data: { phone: input.mobile } });
      }
      if (input.email !== undefined) {
        await tx.user.update({
          where: { id: user.id },
          data: { email: input.email },
        });
      }
      if (credentialChange) {
        const now = new Date();
        await tx.userSession.updateMany({ where: { userId, status: SessionStatus.ACTIVE },
          data: { status: SessionStatus.REVOKED, revokedAt: now, revokedReason: 'credential_change' } });
        await tx.refreshToken.updateMany({ where: { userId, revoked: false },
          data: { revoked: true, revokedAt: now } });
      }
      if (
        input.mobile !== undefined ||
        input.name !== undefined ||
        nextAddress !== undefined ||
        input.locale !== undefined ||
        primaryVillageId !== undefined ||
        primaryVillageName !== undefined ||
        locationData !== undefined
      ) {
        await tx.customerProfile.update({
          where: { id: user.customerProfile!.id },
          data: {
            ...(input.name !== undefined ? { displayName: input.name } : {}),
            ...(nextAddress !== undefined
              ? { addressJson: nextAddress as Prisma.InputJsonValue }
              : {}),
            ...(input.locale !== undefined ? { locale: input.locale } : {}),
            ...(primaryVillageId !== undefined
              ? { primaryVillageId: primaryVillageId ?? null }
              : {}),
            ...(primaryVillageName !== undefined
              ? { primaryVillageName: primaryVillageName ?? null }
              : {}),
            ...(locationData ?? {}),
            ...(profileCompletedAt !== undefined ? { profileCompletedAt } : {}),
          },
        });
      }
    });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        if (input.mobile && await prisma.user.findFirst({
          where: { phone: input.mobile, NOT: { id: userId } }, select: { id: true },
        })) return { ok: false, httpStatus: 409, code: 'DUPLICATE_PHONE' };
        if (input.email) return { ok: false, httpStatus: 409, code: 'EMAIL_IN_USE' };
      }
      throw error;
    }
    if (credentialChange) {
      recordAuthAuditFireAndForget({ action: 'SESSION_REVOKED', channel: 'mobile', userId,
        metadata: { reason: 'credential_change' } });
    }

    const me = await getCustomerProfileService().getMobileMe(userId);
    if (!me) {
      return { ok: false, httpStatus: 404, code: 'CUSTOMER_PROFILE_MISSING' };
    }
    return { ok: true, data: me, ...(credentialChange ? { reauthenticationRequired: true } : {}) };
  }
}

let defaultCustomerAddressService: CustomerAddressService | null = null;

export function getCustomerAddressService(): CustomerAddressService {
  if (!defaultCustomerAddressService) {
    defaultCustomerAddressService = new CustomerAddressService();
  }
  return defaultCustomerAddressService;
}
