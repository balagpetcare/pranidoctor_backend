import { authJsonError, authJsonOk } from '../../auth/i18n/compat-error.js';
import { normalizeLocaleTag } from '../../auth/i18n/locale.js';
import {
  getCustomerAddressService,
  type PatchMobileMeInput,
} from '../customer-address.service.js';
import { parseMobileMeMultipartPatch } from './mobile-me-multipart.js';
import { getCustomerProfileService } from '../customer-profile.service.js';
import { z } from 'zod';

const patchBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().max(200).optional(),
  mobile: z.string().trim().min(8).max(32).optional(),
  currentPassword: z.string().min(1).max(200).optional(),
  area: z.string().trim().min(1).max(500).optional(),
  locale: z.enum(['bn-BD', 'en-US']).optional(),
  address: z
    .object({
      divisionId: z.string().min(1).optional(),
      districtId: z.string().min(1).optional(),
      upazilaId: z.string().min(1).optional(),
      unionId: z.string().min(1).optional(),
      villageId: z.string().min(1).optional(),
      villageName: z.string().trim().min(1).max(120).optional(),
      line1: z.string().trim().max(500).optional(),
      postalCode: z.string().trim().max(20).optional(),
    })
    .strict()
    .optional(),
  fullAddress: z
    .object({
      line1: z.string().trim().max(500).optional(),
      postalCode: z.string().trim().max(20).optional(),
    })
    .strict()
    .optional(),
  location: z
    .object({
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
    })
    .strict()
    .optional(),
});

function localeOpt(profileLocale: string | undefined): string | null {
  return profileLocale ?? null;
}

export async function handleMobileMeGet(
  request: Request,
  userId: string,
  profileLocale: string | undefined,
): Promise<Response> {
  try {
    const me = await getCustomerProfileService().getMobileMe(userId);
    if (!me) {
      return authJsonError(request, 'NOT_FOUND', 404, {
        messageKey: 'CUSTOMER_PROFILE_MISSING',
        profileLocale: localeOpt(profileLocale),
      });
    }
    return authJsonOk(request, me, undefined, { profileLocale: localeOpt(profileLocale) });
  } catch {
    return authJsonError(request, 'DATABASE_ERROR', 500, {
      messageKey: 'DATABASE_ERROR',
      profileLocale: localeOpt(profileLocale),
    });
  }
}

export async function handleMobileMePatch(
  request: Request,
  userId: string,
  profileLocale: string | undefined,
  customerProfileId?: string,
): Promise<Response> {
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('multipart/form-data')) {
    if (!customerProfileId) {
      return authJsonError(request, 'UNAUTHORIZED', 401, {
        messageKey: 'UNAUTHORIZED',
        profileLocale: localeOpt(profileLocale),
      });
    }
    const parsedMultipart = await parseMobileMeMultipartPatch(
      request,
      userId,
      customerProfileId,
    );
    if (!parsedMultipart.ok) {
      return authJsonError(request, parsedMultipart.code, parsedMultipart.httpStatus, {
        details: parsedMultipart.details,
        profileLocale: localeOpt(profileLocale),
      });
    }
    return applyMobileMePatch(request, userId, profileLocale, parsedMultipart.input);
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return authJsonError(request, 'INVALID_JSON', 400, {
      messageKey: 'INVALID_JSON',
      profileLocale: localeOpt(profileLocale),
    });
  }

  if (json !== null && typeof json === 'object' && !Array.isArray(json)) {
    const body = { ...(json as Record<string, unknown>) };
    if (body.email === '') delete body.email;
    json = body;
  }

  const parsed = patchBodySchema.safeParse(json);
  if (!parsed.success) {
    return authJsonError(request, 'VALIDATION_ERROR', 422, {
      messageKey: 'VALIDATION_ERROR_INVALID_BODY',
      details: parsed.error.flatten(),
      profileLocale: localeOpt(profileLocale),
    });
  }

  const { name, email, mobile, currentPassword, area, locale, address, fullAddress, location } = parsed.data;
  if (
    name === undefined &&
    email === undefined &&
    mobile === undefined &&
    area === undefined &&
    locale === undefined &&
    address === undefined &&
    fullAddress === undefined &&
    location === undefined
  ) {
    return authJsonError(request, 'VALIDATION_ERROR', 422, {
      messageKey: 'VALIDATION_ERROR_NO_FIELDS',
      profileLocale: localeOpt(profileLocale),
    });
  }

  if (locale !== undefined && !normalizeLocaleTag(locale)) {
    return authJsonError(request, 'VALIDATION_ERROR', 422, {
      messageKey: 'VALIDATION_ERROR',
      profileLocale: localeOpt(profileLocale),
    });
  }

  if ((mobile !== undefined || email !== undefined) && currentPassword === undefined) {
    return authJsonError(request, 'VALIDATION_ERROR', 422, {
      messageKey: 'VALIDATION_ERROR',
      profileLocale: localeOpt(profileLocale),
    });
  }
  const patchInput: PatchMobileMeInput = {};
  if (name !== undefined) patchInput.name = name;
  if (email !== undefined) patchInput.email = email;
  if (mobile !== undefined) patchInput.mobile = mobile;
  if (currentPassword !== undefined) patchInput.currentPassword = currentPassword;
  if (area !== undefined) patchInput.area = area;
  if (locale !== undefined) patchInput.locale = locale;
  if (address !== undefined) {
    const addr: NonNullable<PatchMobileMeInput['address']> = {};
    if (address.divisionId) addr.divisionId = address.divisionId;
    if (address.districtId) addr.districtId = address.districtId;
    if (address.upazilaId) addr.upazilaId = address.upazilaId;
    if (address.unionId) addr.unionId = address.unionId;
    if (address.villageId) addr.villageId = address.villageId;
    if (address.villageName) addr.villageName = address.villageName;
    if (address.line1) addr.line1 = address.line1;
    if (address.postalCode) addr.postalCode = address.postalCode;
    patchInput.address = addr;
  }
  if (fullAddress !== undefined) {
    patchInput.fullAddress = {
      ...(fullAddress.line1 !== undefined ? { line1: fullAddress.line1 } : {}),
      ...(fullAddress.postalCode !== undefined ? { postalCode: fullAddress.postalCode } : {}),
    };
  }
  if (location !== undefined) {
    patchInput.location = { latitude: location.latitude, longitude: location.longitude };
  }

  return applyMobileMePatch(request, userId, profileLocale, patchInput);
}

async function applyMobileMePatch(
  request: Request,
  userId: string,
  profileLocale: string | undefined,
  patchInput: PatchMobileMeInput,
): Promise<Response> {
  try {
    const result = await getCustomerAddressService().patchMobileMe(userId, patchInput);

    if (!result.ok) {
      const key =
        result.code === 'INVALID_CREDENTIALS'
          ? 'INVALID_CREDENTIALS'
          : result.code === 'DUPLICATE_PHONE'
          ? 'CRED_DUPLICATE_PHONE'
          : result.code === 'EMAIL_IN_USE'
            ? 'EMAIL_IN_USE'
          : result.code === 'CUSTOMER_PROFILE_MISSING'
            ? 'CUSTOMER_PROFILE_MISSING'
            : 'VALIDATION_ERROR';
      return authJsonError(request, result.code, result.httpStatus, {
        messageKey: key,
        details: result.details,
        profileLocale: localeOpt(profileLocale),
      });
    }

    return authJsonOk(request, { ...result.data, ...(result.reauthenticationRequired ? { reauthenticationRequired: true } : {}) }, undefined, {
      profileLocale: result.data.locale,
    });
  } catch {
    return authJsonError(request, 'DATABASE_ERROR', 500, {
      messageKey: 'DATABASE_ERROR',
      profileLocale: localeOpt(profileLocale),
    });
  }
}
