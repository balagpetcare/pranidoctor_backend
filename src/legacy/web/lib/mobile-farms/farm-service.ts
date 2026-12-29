import { randomUUID } from "node:crypto";

import type { Farm, FarmTypeConfig, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

import { assertValidFarmSelection, loadFarmKindLabels } from "./catalog-service.js";
import type { CreateFarmBody, UpdateFarmBody } from "./schemas.js";

export type FarmKindDto = {
  code: string;
  labelBn: string;
  labelEn: string;
  isFlock: boolean;
};

export type FarmDto = {
  id: string;
  name: string;
  type: string;
  subType: string | null;
  kind: FarmKindDto;
  subKind: FarmKindDto | null;
  locationLabel: string;
  address: {
    divisionId: string | null;
    districtId: string | null;
    upazilaId: string | null;
    unionId: string | null;
    villageId: string | null;
    villageName: string | null;
    line1: string | null;
  };
  coverPhotoUrl: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

const FALLBACK_OTHER = { labelBn: "অন্যান্য খামার", labelEn: "Other farm" };

export function toFarmDto(f: Farm, labels: Map<string, FarmTypeConfig>): FarmDto {
  const typeRow = labels.get(f.type);
  const subRow = f.subType ? labels.get(f.subType) : undefined;
  return {
    id: f.id,
    name: f.name,
    type: f.type,
    subType: f.subType,
    kind: {
      code: f.type,
      labelBn: typeRow?.labelBn ?? FALLBACK_OTHER.labelBn,
      labelEn: typeRow?.labelEn ?? FALLBACK_OTHER.labelEn,
      isFlock: typeRow?.unit === "FLOCK",
    },
    subKind:
      f.subType && subRow
        ? {
            code: f.subType,
            labelBn: subRow.labelBn,
            labelEn: subRow.labelEn,
            isFlock: typeRow?.unit === "FLOCK",
          }
        : null,
    locationLabel: f.locationLabel ?? f.villageName ?? "",
    address: {
      divisionId: f.divisionId,
      districtId: f.districtId,
      upazilaId: f.upazilaId,
      unionId: f.unionId,
      villageId: f.villageId,
      villageName: f.villageName,
      line1: f.line1,
    },
    coverPhotoUrl: f.coverPhotoUrl,
    active: f.active,
    createdAt: f.createdAt.toISOString(),
    updatedAt: f.updatedAt.toISOString(),
  };
}

export async function listFarmsForCustomer(
  customerId: string,
  opts: { archived?: boolean } = {},
): Promise<FarmDto[]> {
  const rows = await prisma.farm.findMany({
    where: { customerId, active: !opts.archived },
    orderBy: opts.archived ? { updatedAt: "desc" } : { createdAt: "asc" },
  });
  const labels = await loadFarmKindLabels(
    rows.flatMap((r) => [r.type, r.subType ?? ""]),
  );
  return rows.map((r) => toFarmDto(r, labels));
}

export async function getFarmForCustomer(
  customerId: string,
  id: string,
): Promise<FarmDto> {
  const row = await prisma.farm.findFirst({ where: { id, customerId, active: true } });
  if (!row) throw new Error("FARM_NOT_FOUND");
  return toFarmDto(row, await loadFarmKindLabels([row.type, row.subType ?? ""]));
}

export async function createFarmForCustomer(
  customerId: string,
  body: CreateFarmBody,
): Promise<FarmDto> {
  const id = body.id ?? `farm-${randomUUID()}`;
  if (body.id) {
    const existing = await prisma.farm.findUnique({ where: { id } });
    if (existing) {
      if (existing.customerId !== customerId) throw new Error("FARM_ID_TAKEN");
      return toFarmDto(
        existing,
        await loadFarmKindLabels([existing.type, existing.subType ?? ""]),
      );
    }
  }
  await assertValidFarmSelection(body.type, body.subType);
  // One section per farm type: dairy / fattening / calf are animal groups inside the one cattle section,
  // and layer / broiler / sonali are flocks inside the one poultry section.
  const sameType = await prisma.farm.findFirst({
    where: { customerId, type: body.type, active: true },
    orderBy: { createdAt: "asc" },
  });
  if (sameType) {
    return toFarmDto(sameType, await loadFarmKindLabels([sameType.type, sameType.subType ?? ""]));
  }
  const site = await ensureSiteForCustomer(customerId, body);
  await assertNoActiveFarmOfType(customerId, body.type, body.subType ?? null);
  const row = await prisma.farm
    .create({
    data: {
      id,
      customerId,
      siteId: site.id,
      name: body.name,
      type: body.type,
      subType: body.subType ?? null,
      divisionId: body.divisionId ?? null,
      districtId: body.districtId ?? null,
      upazilaId: body.upazilaId ?? null,
      unionId: body.unionId ?? null,
      villageId: body.villageId ?? null,
      villageName: body.villageName ?? null,
      line1: body.line1 ?? null,
      locationLabel: body.locationLabel ?? null,
      coverPhotoUrl: body.coverPhotoUrl ?? null,
    },
  })
    .catch(async (e: unknown) => {
      // Concurrent create: the partial unique index (customerId, type) WHERE active won.
      if ((e as { code?: string })?.code === "P2002") {
        await assertNoActiveFarmOfType(customerId, body.type, body.subType ?? null);
      }
      throw e;
    });
  return toFarmDto(row, await loadFarmKindLabels([row.type, row.subType ?? ""]));
}

/** One active section per (type, sub type) per customer. Throws FARM_TYPE_ALREADY_EXISTS:<farmId>. */
async function assertNoActiveFarmOfType(
  customerId: string,
  type: string,
  subType: string | null | undefined,
  exceptId?: string,
): Promise<void> {
  const clash = await prisma.farm.findFirst({
    where: {
      customerId,
      type,
      subType: subType ?? null,
      active: true,
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash) throw new Error(`FARM_TYPE_ALREADY_EXISTS:${clash.id}`);
}

/** The customer's single farm (site). Created on first use from the given seed (usually the first section). */
export async function ensureSiteForCustomer(
  customerId: string,
  seed: {
    name: string;
    coverPhotoUrl?: string | null | undefined;
    divisionId?: string | null | undefined;
    districtId?: string | null | undefined;
    upazilaId?: string | null | undefined;
    unionId?: string | null | undefined;
    villageId?: string | null | undefined;
    villageName?: string | null | undefined;
    line1?: string | null | undefined;
    locationLabel?: string | null | undefined;
  },
) {
  const existing = await prisma.farmSite.findUnique({ where: { customerId } });
  if (existing) return existing;
  return prisma.farmSite.upsert({
    where: { customerId },
    update: {},
    create: {
      customerId,
      name: seed.name,
      coverPhotoUrl: seed.coverPhotoUrl ?? null,
      divisionId: seed.divisionId ?? null,
      districtId: seed.districtId ?? null,
      upazilaId: seed.upazilaId ?? null,
      unionId: seed.unionId ?? null,
      villageId: seed.villageId ?? null,
      villageName: seed.villageName ?? null,
      line1: seed.line1 ?? null,
      locationLabel: seed.locationLabel ?? null,
    },
  }).catch(async (error: unknown) => {
    if ((error as { code?: string })?.code === "P2002") {
      return prisma.farmSite.findUniqueOrThrow({ where: { customerId } });
    }
    throw error;
  });
}

/** Soft delete: hides the farm; animals, batches and ledgers stay intact and can be restored. */
export async function archiveFarmForCustomer(customerId: string, id: string): Promise<FarmDto> {
  const existing = await prisma.farm.findFirst({ where: { id, customerId, active: true } });
  if (!existing) throw new Error("FARM_NOT_FOUND");
  const row = await prisma.farm.update({ where: { id }, data: { active: false } });
  return toFarmDto(row, await loadFarmKindLabels([row.type, row.subType ?? ""]));
}

export async function restoreFarmForCustomer(customerId: string, id: string): Promise<FarmDto> {
  const existing = await prisma.farm.findFirst({ where: { id, customerId, active: false } });
  if (!existing) throw new Error("FARM_NOT_FOUND");
  await assertNoActiveFarmOfType(customerId, existing.type, existing.subType, id);
  const row = await prisma.farm.update({ where: { id }, data: { active: true } });
  return toFarmDto(row, await loadFarmKindLabels([row.type, row.subType ?? ""]));
}

export async function updateFarmForCustomer(
  customerId: string,
  id: string,
  body: UpdateFarmBody,
): Promise<FarmDto> {
  const existing = await prisma.farm.findFirst({ where: { id, customerId, active: true } });
  if (!existing) throw new Error("FARM_NOT_FOUND");

  const data: Prisma.FarmUpdateInput = {};
  if (body.name !== undefined) data.name = body.name;
  if (body.type !== undefined) {
    await assertValidFarmSelection(body.type, body.subType);
    if (body.type !== existing.type || (body.subType ?? null) !== existing.subType) {
      await assertNoActiveFarmOfType(customerId, body.type, body.subType ?? null, id);
    }
    if (body.type !== existing.type) {
      // Animals already in this farm must still fit the new farm type.
      const misfit = await prisma.animal.count({
        where: {
          farmId: id,
          deletedAt: null,
          species: { NOT: { farmTypeCodes: { has: body.type } } },
        },
      });
      if (misfit > 0) throw new Error("FARM_TYPE_HAS_INCOMPATIBLE_ANIMALS");
    }
    data.type = body.type;
    data.subType = body.subType ?? null;
  } else if (body.subType !== undefined) {
    await assertValidFarmSelection(existing.type, body.subType);
    await assertNoActiveFarmOfType(customerId, existing.type, body.subType, id);
    data.subType = body.subType;
  }
  for (const key of [
    "divisionId",
    "districtId",
    "upazilaId",
    "unionId",
    "villageId",
    "villageName",
    "line1",
    "locationLabel",
  ] as const) {
    if (body[key] !== undefined) data[key] = body[key];
  }
  if (body.coverPhotoUrl !== undefined) data.coverPhotoUrl = body.coverPhotoUrl;

  const row = await prisma.farm.update({ where: { id }, data });
  return toFarmDto(row, await loadFarmKindLabels([row.type, row.subType ?? ""]));
}
