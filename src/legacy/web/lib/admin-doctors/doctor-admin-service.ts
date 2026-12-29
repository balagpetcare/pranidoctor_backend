import bcrypt from "bcryptjs";
import type { z } from "zod";

import {
  Prisma,
  DoctorTrackKind,
  ProviderStatus,
  UserRole,
  UserStatus,
} from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { adminSetCoverageInTransaction } from "@modules/partner-auth/partner-coverage.service.js";
import { scanDeep } from "@modules/contact-guard/detect.js";

import {
  createDoctorBodySchema,
  listDoctorsQuerySchema,
  patchDoctorBodySchema,
} from "./schemas.js";

const BCRYPT_COST = 12;
const doctorAccountRoles = [UserRole.DOCTOR, UserRole.CUSTOMER, UserRole.AI_TECHNICIAN, UserRole.HEALTH_WORKER];

export const doctorDetailInclude = {
  user: {
    select: {
      id: true,
      email: true,
      phone: true,
      role: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  },
  doctorProfileAreas: {
    include: {
      area: {
        select: {
          id: true,
          name: true,
          nameBn: true,
          slug: true,
          type: true,
          isActive: true,
        },
      },
    },
    orderBy: [{ priority: "asc" }, { createdAt: "asc" }],
  },
  doctorProfileServiceCategories: {
    include: {
      serviceCategory: {
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.DoctorProfileInclude;

export type DoctorDetailPayload = Prisma.DoctorProfileGetPayload<{
  include: typeof doctorDetailInclude;
}>;

function decimalToString(d: unknown): string | null {
  if (d == null) return null;
  if (typeof (d as { toString?: () => string }).toString === "function") {
    return (d as { toString: () => string }).toString();
  }
  return String(d);
}

/** Maps lifecycle to UI-friendly labels (existing `ProviderStatus` kept as source of truth). */
export function verificationSummary(profile: {
  providerStatus: ProviderStatus;
  verifiedAt: Date | null;
}): string {
  switch (profile.providerStatus) {
    case ProviderStatus.REJECTED:
      return "REJECTED";
    case ProviderStatus.SUSPENDED:
      return "SUSPENDED";
    case ProviderStatus.PENDING_VERIFICATION:
      return profile.verifiedAt ? "VERIFIED_PENDING_APPROVAL" : "PENDING_VERIFICATION";
    case ProviderStatus.ACTIVE:
      return profile.verifiedAt ? "VERIFIED_ACTIVE" : "APPROVED_ACTIVE";
    default:
      return "UNKNOWN";
  }
}

export function serializeDoctorDetail(row: DoctorDetailPayload) {
  const { user, doctorProfileAreas, doctorProfileServiceCategories, ...profile } =
    row;

  return {
    ...profile,
    visitFeeBdt: decimalToString(profile.visitFeeBdt ?? null),
    user,
    verificationSummary: verificationSummary(profile),
    workingAreas: doctorProfileAreas.map((link) => ({
      id: link.id,
      priority: link.priority,
      area: link.area,
    })),
    serviceCategories: doctorProfileServiceCategories.map((link) => ({
      id: link.id,
      serviceCategory: link.serviceCategory,
    })),
  };
}

export function serializeDoctorListRow(
  row: Prisma.DoctorProfileGetPayload<{
    include: {
      user: {
        select: {
          email: true;
          phone: true;
          status: true;
        };
      };
      _count: {
        select: {
          doctorProfileAreas: true;
          doctorProfileServiceCategories: true;
        };
      };
    };
  }>,
) {
  return {
    id: row.id,
    displayName: row.displayName,
    degree: row.degree,
    licenseNumber: row.licenseNumber,
    specialization: row.specialization,
    providerStatus: row.providerStatus,
    verifiedAt: row.verifiedAt,
    visitFeeBdt: decimalToString(row.visitFeeBdt ?? null),
    acceptsEmergency: row.acceptsEmergency,
    acceptsOnlineConsultation: row.acceptsOnlineConsultation,
    verificationSummary: verificationSummary(row),
    user: row.user,
    counts: {
      workingAreas: row._count.doctorProfileAreas,
      serviceCategories: row._count.doctorProfileServiceCategories,
    },
    updatedAt: row.updatedAt,
  };
}

export async function adminListDoctors(
  raw: z.infer<typeof listDoctorsQuerySchema>,
) {
  const q = raw.q?.trim();
  const where: Prisma.DoctorProfileWhereInput = {
    user: {
      role: { in: doctorAccountRoles },
    },
  };

  const filters: Prisma.DoctorProfileWhereInput[] = [];

  if (raw.providerStatus) {
    filters.push({ providerStatus: raw.providerStatus });
  }

  if (raw.userStatus) {
    filters.push({ user: { status: raw.userStatus } });
  }

  if (q) {
    filters.push({
      OR: [
        { licenseNumber: { contains: q, mode: "insensitive" } },
        { displayName: { contains: q, mode: "insensitive" } },
        { user: { email: { contains: q, mode: "insensitive" } } },
        {
          user: {
            phone: { contains: q, mode: "insensitive" },
          },
        },
      ],
    });
  }

  if (filters.length > 0) {
    where.AND = filters;
  }

  const limit = raw.limit ?? 50;
  const offset = raw.offset ?? 0;

  const [total, rows] = await prisma.$transaction([
    prisma.doctorProfile.count({ where }),
    prisma.doctorProfile.findMany({
      where,
      include: {
        user: {
          select: {
            email: true,
            phone: true,
            status: true,
          },
        },
        _count: {
          select: {
            doctorProfileAreas: true,
            doctorProfileServiceCategories: true,
          },
        },
      },
      orderBy: { updatedAt: "desc" },
      take: limit,
      skip: offset,
    }),
  ]);

  return {
    doctors: rows.map(serializeDoctorListRow),
    meta: { total, limit, offset },
  };
}

export async function adminGetDoctorById(id: string) {
  const row = await prisma.doctorProfile.findFirst({
    where: {
      id,
      user: { role: { in: doctorAccountRoles } },
    },
    include: doctorDetailInclude,
  });
  return row;
}

type CreateBody = z.infer<typeof createDoctorBodySchema>;
type PatchBody = z.infer<typeof patchDoctorBodySchema>;

export async function adminCreateDoctor(body: CreateBody, actor: { id: string; role: string }) {
  if (scanDeep({ displayName: body.displayName, bio: body.bio, specialization: body.specialization }).hit) {
    throw new Error("INVALID_PUBLIC_CONTACT");
  }
  const email = body.email?.toLowerCase() ?? null;
  const phone = body.phone.trim();

  const passwordHash = await bcrypt.hash(body.password, BCRYPT_COST);

  let visitFee: Prisma.Decimal | undefined;
  if (body.visitFeeBdt !== undefined) {
    visitFee = new Prisma.Decimal(body.visitFeeBdt);
  }

  const row = await prisma.$transaction(async (tx) => {
    const areaIds = [...new Set(body.initialAreaIds ?? [])];
    const categoryIds = [...new Set(body.initialServiceCategoryIds ?? [])];
    if (await tx.serviceCategory.count({ where: { id: { in: categoryIds } } }) !== categoryIds.length) throw new Error("INVALID_CATEGORY_IDS");
    const user = await tx.user.create({
      data: {
        email,
        phone,
        passwordHash,
        role: UserRole.DOCTOR,
        status: UserStatus.PENDING_VERIFICATION,
      },
    });

    const doctor = await tx.doctorProfile.create({
      data: {
        userId: user.id,
        displayName: body.displayName,
        licenseNumber: body.licenseNumber.trim(),
        degree: body.degree?.trim() ?? null,
        specialization: body.specialization?.trim() ?? null,
        experienceYears: body.experienceYears ?? null,
        bio: body.bio?.trim() ?? null,
        profilePhotoUrl:
          body.profilePhotoUrl === undefined || body.profilePhotoUrl === ""
            ? null
            : body.profilePhotoUrl.trim(),
        visitFeeBdt: visitFee ?? null,
        onlineFeeBdt: body.onlineFeeBdt == null ? null : new Prisma.Decimal(body.onlineFeeBdt),
        emergencyFeeBdt: body.emergencyFeeBdt == null ? null : new Prisma.Decimal(body.emergencyFeeBdt),
        speciesFocus: [...new Set(body.baseSpecies ?? [])],
        acceptsEmergency: body.acceptsEmergency ?? false,
        acceptsOnlineConsultation: body.acceptsOnlineConsultation ?? false,
        providerStatus: ProviderStatus.PENDING_VERIFICATION,
      },
    });

    if (areaIds.length) {
      const coverage = await adminSetCoverageInTransaction(tx, 'DOCTOR', doctor.id, user.id, areaIds, actor.id, actor.role);
      if (!coverage.ok) throw new Error("INVALID_AREA_IDS");
    }
    if (categoryIds.length) await tx.doctorProfileServiceCategory.createMany({
      data: categoryIds.map((serviceCategoryId) => ({ doctorId: doctor.id, serviceCategoryId })),
    });
    const kinds = [...new Set(body.baseSpecies ?? [])].map((s) =>
      s === "cattle_goat" ? DoctorTrackKind.CATTLE_GOAT : DoctorTrackKind.POULTRY_DUCK);
    if (kinds.length) await tx.doctorTrack.createMany({
      data: kinds.map((kind) => ({ doctorProfileId: doctor.id, kind })),
    });
    await tx.adminAuditEvent.create({ data: {
      actorUserId: actor.id, actorRole: actor.role, action: "DOCTOR_CREATE", targetType: "doctor_profile", targetId: doctor.id,
    } });

    return tx.doctorProfile.findUniqueOrThrow({
      where: { userId: user.id },
      include: doctorDetailInclude,
    });
  });

  return serializeDoctorDetail(row);
}

export async function adminPatchDoctor(id: string, body: PatchBody, actor: { id: string; role: string }) {
  if (scanDeep({ displayName: body.displayName, bio: body.bio, specialization: body.specialization }).hit) {
    throw new Error("INVALID_PUBLIC_CONTACT");
  }
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: { in: doctorAccountRoles } } },
    select: { id: true, userId: true, licenseNumber: true, degree: true, providerStatus: true },
  });

  if (!existing) return null;

  const userData: Prisma.UserUpdateInput = {};
  if (body.email !== undefined) {
    userData.email = body.email?.toLowerCase() ?? null;
  }
  if (body.phone !== undefined) {
    userData.phone = body.phone === null ? null : body.phone.trim();
  }

  const profileData: Prisma.DoctorProfileUpdateInput = {};
  const licenseChanged = body.licenseNumber !== undefined && body.licenseNumber !== existing.licenseNumber;
  const degreeChanged = body.degree !== undefined && body.degree !== existing.degree;
  if ((licenseChanged || degreeChanged) && existing.providerStatus === ProviderStatus.ACTIVE) {
    profileData.providerStatus = ProviderStatus.PENDING_VERIFICATION;
    profileData.verifiedAt = null;
    profileData.reviewNote = null;
    profileData.reviewedAt = null;
  }

  if (body.displayName !== undefined) {
    profileData.displayName = body.displayName;
  }
  if (body.licenseNumber !== undefined) {
    profileData.licenseNumber = body.licenseNumber.trim();
  }
  if (body.degree !== undefined) {
    profileData.degree = body.degree;
  }
  if (body.specialization !== undefined) {
    profileData.specialization = body.specialization;
  }
  if (body.experienceYears !== undefined) {
    profileData.experienceYears = body.experienceYears;
  }
  if (body.bio !== undefined) {
    profileData.bio = body.bio;
  }
  if (body.profilePhotoUrl !== undefined) {
    profileData.profilePhotoUrl =
      body.profilePhotoUrl === null || body.profilePhotoUrl === ""
        ? null
        : body.profilePhotoUrl.trim();
  }
  if (body.visitFeeBdt !== undefined) {
    profileData.visitFeeBdt =
      body.visitFeeBdt === null ? null : new Prisma.Decimal(body.visitFeeBdt);
  }
  if (body.onlineFeeBdt !== undefined) {
    profileData.onlineFeeBdt = body.onlineFeeBdt === null ? null : new Prisma.Decimal(body.onlineFeeBdt);
  }
  if (body.emergencyFeeBdt !== undefined) {
    profileData.emergencyFeeBdt = body.emergencyFeeBdt === null ? null : new Prisma.Decimal(body.emergencyFeeBdt);
  }
  if (body.acceptsEmergency !== undefined) {
    profileData.acceptsEmergency = body.acceptsEmergency;
  }
  if (body.acceptsOnlineConsultation !== undefined) {
    profileData.acceptsOnlineConsultation = body.acceptsOnlineConsultation;
  }

  const row = await prisma.$transaction(async (tx) => {
    if (licenseChanged || degreeChanged) {
      await tx.partnerDocument.updateMany({
        where: { userId: existing.userId, role: "DOCTOR", reviewStatus: "APPROVED",
          type: { in: [...(licenseChanged ? ["BVC_CERTIFICATE" as const] : []), ...(degreeChanged ? ["DEGREE_CERTIFICATE" as const] : [])] } },
        data: { reviewStatus: "PENDING_REVIEW", reviewedAt: null, reviewNote: null },
      });
    }
    if (body.initialAreaIds !== undefined) {
      const ids = [...new Set(body.initialAreaIds)];
      const coverage = await adminSetCoverageInTransaction(tx, 'DOCTOR', id, existing.userId, ids, actor.id, actor.role);
      if (!coverage.ok) throw new Error("INVALID_AREA_IDS");
    }
    if (body.initialServiceCategoryIds !== undefined) {
      const ids = [...new Set(body.initialServiceCategoryIds)];
      if (await tx.serviceCategory.count({ where: { id: { in: ids } } }) !== ids.length) throw new Error("INVALID_CATEGORY_IDS");
      await tx.doctorProfileServiceCategory.deleteMany({ where: { doctorId: id } });
      if (ids.length) await tx.doctorProfileServiceCategory.createMany({
        data: ids.map((serviceCategoryId) => ({ doctorId: id, serviceCategoryId })),
      });
    }
    if (Object.keys(userData).length > 0) {
      await tx.user.update({
        where: { id: existing.userId },
        data: userData,
      });
    }

    if (Object.keys(profileData).length > 0) {
      await tx.doctorProfile.update({
        where: { id: existing.id },
        data: profileData,
      });
    }
    await tx.adminAuditEvent.create({ data: {
      actorUserId: actor.id, actorRole: actor.role, action: "DOCTOR_UPDATE", targetType: "doctor_profile", targetId: id,
    } });

    return tx.doctorProfile.findUniqueOrThrow({
      where: { id: existing.id },
      include: doctorDetailInclude,
    });
  });

  return serializeDoctorDetail(row);
}

export async function adminApproveDoctor(id: string) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true, userId: true },
  });
  if (!existing) return null;

  const row = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: existing.userId },
      data: { status: UserStatus.ACTIVE },
    });

    await tx.doctorProfile.update({
      where: { id: existing.id },
      data: {
        providerStatus: ProviderStatus.ACTIVE,
      },
    });

    return tx.doctorProfile.findUniqueOrThrow({
      where: { id: existing.id },
      include: doctorDetailInclude,
    });
  });

  return serializeDoctorDetail(row);
}

export async function adminRejectDoctor(id: string) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true, userId: true },
  });
  if (!existing) return null;

  const row = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: existing.userId },
      data: { status: UserStatus.SUSPENDED },
    });

    await tx.doctorProfile.update({
      where: { id: existing.id },
      data: { providerStatus: ProviderStatus.REJECTED },
    });

    return tx.doctorProfile.findUniqueOrThrow({
      where: { id: existing.id },
      include: doctorDetailInclude,
    });
  });

  return serializeDoctorDetail(row);
}

export async function adminVerifyDoctor(id: string) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true },
  });
  if (!existing) return null;

  const row = await prisma.doctorProfile.update({
    where: { id: existing.id },
    data: {
      verifiedAt: new Date(),
    },
    include: doctorDetailInclude,
  });

  return serializeDoctorDetail(row);
}

export async function adminActivateDoctor(id: string) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true, userId: true, providerStatus: true },
  });
  if (!existing) return null;

  if (existing.providerStatus === ProviderStatus.REJECTED) {
    throw new Error("CANNOT_ACTIVATE_REJECTED");
  }

  const row = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: existing.userId },
      data: { status: UserStatus.ACTIVE },
    });

    return tx.doctorProfile.update({
      where: { id: existing.id },
      data: {
        providerStatus: ProviderStatus.ACTIVE,
      },
      include: doctorDetailInclude,
    });
  });

  return serializeDoctorDetail(row);
}

export async function adminSuspendDoctor(id: string) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true, userId: true },
  });
  if (!existing) return null;

  const row = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: existing.userId },
      data: { status: UserStatus.SUSPENDED },
    });

    await tx.doctorProfile.update({
      where: { id: existing.id },
      data: { providerStatus: ProviderStatus.SUSPENDED },
    });

    return tx.doctorProfile.findUniqueOrThrow({
      where: { id: existing.id },
      include: doctorDetailInclude,
    });
  });

  return serializeDoctorDetail(row);
}

export async function adminReplaceWorkingAreas(id: string, areaIds: string[]) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true },
  });
  if (!existing) return null;

  const uniqueIds = [...new Set(areaIds)];

  if (uniqueIds.length === 0) {
    await prisma.doctorProfileArea.deleteMany({
      where: { doctorId: existing.id },
    });
    const row = await prisma.doctorProfile.findUniqueOrThrow({
      where: { id: existing.id },
      include: doctorDetailInclude,
    });
    return serializeDoctorDetail(row);
  }

  const areas = await prisma.area.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true },
  });

  if (areas.length !== uniqueIds.length) {
    throw new Error("INVALID_AREA_IDS");
  }

  await prisma.$transaction(async (tx) => {
    await tx.doctorProfileArea.deleteMany({
      where: { doctorId: existing.id },
    });

    await tx.doctorProfileArea.createMany({
      data: uniqueIds.map((areaId, index) => ({
        doctorId: existing.id,
        areaId,
        priority: index + 1,
      })),
    });
  });

  const row = await prisma.doctorProfile.findUniqueOrThrow({
    where: { id: existing.id },
    include: doctorDetailInclude,
  });

  return serializeDoctorDetail(row);
}

export async function adminReplaceServiceCategories(
  id: string,
  categoryIds: string[],
) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true },
  });
  if (!existing) return null;

  const uniqueIds = [...new Set(categoryIds)];

  if (uniqueIds.length === 0) {
    await prisma.doctorProfileServiceCategory.deleteMany({
      where: { doctorId: existing.id },
    });
    const row = await prisma.doctorProfile.findUniqueOrThrow({
      where: { id: existing.id },
      include: doctorDetailInclude,
    });
    return serializeDoctorDetail(row);
  }

  const cats = await prisma.serviceCategory.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true },
  });

  if (cats.length !== uniqueIds.length) {
    throw new Error("INVALID_CATEGORY_IDS");
  }

  await prisma.$transaction(async (tx) => {
    await tx.doctorProfileServiceCategory.deleteMany({
      where: { doctorId: existing.id },
    });

    await tx.doctorProfileServiceCategory.createMany({
      data: uniqueIds.map((serviceCategoryId) => ({
        doctorId: existing.id,
        serviceCategoryId,
      })),
    });
  });

  const row = await prisma.doctorProfile.findUniqueOrThrow({
    where: { id: existing.id },
    include: doctorDetailInclude,
  });

  return serializeDoctorDetail(row);
}

export async function adminUpdateVisitFee(
  id: string,
  value: Prisma.Decimal | null,
) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true },
  });
  if (!existing) return null;

  const row = await prisma.doctorProfile.update({
    where: { id: existing.id },
    data: { visitFeeBdt: value },
    include: doctorDetailInclude,
  });

  return serializeDoctorDetail(row);
}

export async function adminUpdateEmergency(id: string, accepts: boolean) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true },
  });
  if (!existing) return null;

  const row = await prisma.doctorProfile.update({
    where: { id: existing.id },
    data: { acceptsEmergency: accepts },
    include: doctorDetailInclude,
  });

  return serializeDoctorDetail(row);
}

export async function adminUpdateOnlineConsultation(id: string, accepts: boolean) {
  const existing = await prisma.doctorProfile.findFirst({
    where: { id, user: { role: UserRole.DOCTOR } },
    select: { id: true },
  });
  if (!existing) return null;

  const row = await prisma.doctorProfile.update({
    where: { id: existing.id },
    data: { acceptsOnlineConsultation: accepts },
    include: doctorDetailInclude,
  });

  return serializeDoctorDetail(row);
}
