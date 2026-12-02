import { prisma } from "@/lib/prisma";

import { loadFarmKindLabels } from "./catalog-service";
import { createFarmForCustomer, ensureSiteForCustomer, listFarmsForCustomer, toFarmDto, type FarmDto } from "./farm-service";
import type { CreateSectionBody, UpdateSiteBody } from "./site-schemas";

export type SiteDto = {
  id: string;
  name: string;
  coverPhotoUrl: string | null;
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
  createdAt: string;
  updatedAt: string;
};

type SiteRow = NonNullable<Awaited<ReturnType<typeof prisma.farmSite.findUnique>>>;

function toSiteDto(s: SiteRow): SiteDto {
  return {
    id: s.id,
    name: s.name,
    coverPhotoUrl: s.coverPhotoUrl,
    locationLabel: s.locationLabel ?? s.villageName ?? "",
    address: {
      divisionId: s.divisionId,
      districtId: s.districtId,
      upazilaId: s.upazilaId,
      unionId: s.unionId,
      villageId: s.villageId,
      villageName: s.villageName,
      line1: s.line1,
    },
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

/** The customer's farm and its active sections. `site` is null until the first section is created. */
export async function getSiteForCustomer(customerId: string): Promise<{ site: SiteDto | null; sections: FarmDto[] }> {
  const [site, sections] = await Promise.all([
    prisma.farmSite.findUnique({ where: { customerId } }),
    listFarmsForCustomer(customerId),
  ]);
  return { site: site ? toSiteDto(site) : null, sections };
}

export async function updateSiteForCustomer(customerId: string, body: UpdateSiteBody): Promise<SiteDto> {
  let site = await prisma.farmSite.findUnique({ where: { customerId } });
  if (!site) {
    // First setup: the farm is created here (name is required).
    if (!body.name) throw new Error("SITE_NAME_REQUIRED");
    site = await ensureSiteForCustomer(customerId, { ...body, name: body.name });
  }
  const data: Record<string, unknown> = {};
  for (const k of [
    "name",
    "coverPhotoUrl",
    "divisionId",
    "districtId",
    "upazilaId",
    "unionId",
    "villageId",
    "villageName",
    "line1",
    "locationLabel",
  ] as const) {
    if (body[k] !== undefined) data[k] = body[k];
  }
  const row = await prisma.farmSite.update({ where: { customerId }, data });
  // Keep sections' address in step with the farm so older screens stay consistent.
  const address: Record<string, unknown> = {};
  for (const k of ["divisionId", "districtId", "upazilaId", "unionId", "villageId", "villageName", "line1", "locationLabel"] as const) {
    if (body[k] !== undefined) address[k] = body[k];
  }
  if (Object.keys(address).length > 0) {
    await prisma.farm.updateMany({ where: { siteId: site.id }, data: address });
  }
  return toSiteDto(row);
}

/** Adds a section (type + optional sub type) to the customer's farm. Address and name come from the farm. */
export async function addSectionForCustomer(customerId: string, body: CreateSectionBody): Promise<FarmDto> {
  const site = await prisma.farmSite.findUnique({ where: { customerId } });
  if (!site) throw new Error("SITE_NOT_FOUND");
  if (!site.unionId) throw new Error("SITE_ADDRESS_REQUIRED");
  const labels = await loadFarmKindLabels([body.type, body.subType ?? ""]);
  const label = labels.get(body.subType ?? "")?.labelBn ?? labels.get(body.type)?.labelBn ?? body.type;
  return createFarmForCustomer(customerId, {
    name: label,
    type: body.type,
    subType: body.subType,
    divisionId: site.divisionId ?? undefined,
    districtId: site.districtId ?? undefined,
    upazilaId: site.upazilaId ?? undefined,
    unionId: site.unionId ?? undefined,
    villageId: site.villageId ?? undefined,
    villageName: site.villageName ?? undefined,
    line1: site.line1 ?? undefined,
    locationLabel: site.locationLabel ?? undefined,
    coverPhotoUrl: site.coverPhotoUrl ?? undefined,
  });
}

export { ensureSiteForCustomer, toFarmDto };
