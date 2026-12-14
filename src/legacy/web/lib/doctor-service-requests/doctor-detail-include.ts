import type { Prisma } from "@/generated/prisma/client";

/**
 * Doctor case detail — animal + category + assignment + minimal customer (no PII).
 */
export const doctorServiceRequestDetailInclude = {
  serviceCategory: { select: { id: true, name: true, slug: true } },
  animal: {
    select: {
      id: true,
      name: true,
      kind: true,
      status: true,
      species: { select: { code: true, labelBn: true, labelEn: true } },
      breedNote: true,
      breed: { select: { labelBn: true, labelEn: true } },
      measurements: { where: { weightKg: { not: null } }, orderBy: { measuredAt: "desc" as const }, take: 1, select: { weightKg: true } },
      notes: true,
    },
  },
  assignedDoctor: { select: { id: true, displayName: true } },
  assignedTechnician: { select: { id: true, displayName: true } },
  customer: {
    select: {
      id: true,
      displayName: true,
    },
  },
} satisfies Prisma.ServiceRequestInclude;

export function buildDoctorCaseDetailInclude(doctorProfileId: string) {
  return {
    ...doctorServiceRequestDetailInclude,
    treatmentCases: {
      where: { doctorId: doctorProfileId },
      orderBy: [{ recordedAt: "desc" as const }, { createdAt: "desc" as const }],
    },
    prescriptions: {
      where: { doctorId: doctorProfileId },
      orderBy: { createdAt: "desc" as const },
      include: {
        items: { orderBy: { createdAt: "asc" as const } },
      },
    },
    billingRecords: {
      where: { doctorId: doctorProfileId },
      orderBy: { createdAt: "desc" as const },
      take: 1,
    },
  } satisfies Prisma.ServiceRequestInclude;
}

export type DoctorServiceRequestDetailRow = Prisma.ServiceRequestGetPayload<{
  include: typeof doctorServiceRequestDetailInclude;
}>;

export type DoctorServiceRequestCaseRow = Prisma.ServiceRequestGetPayload<{
  include: ReturnType<typeof buildDoctorCaseDetailInclude>;
}>;