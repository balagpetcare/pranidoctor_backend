import { OfferingApproval, Prisma, ProviderKind, ProviderServiceMode } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import type { DoctorTrackKey } from './doctor-tracks.rules.js';
import { tracksOfDoctor } from './doctor-tracks.service.js';
import { loadCatalogDefaults } from './catalog-admin.service.js';
import { notifyDoctorSubmission, notifyProviderServiceSubmission, reopenDoctorProfile } from './doctor-review-notifications.js';
import { effectiveContent, type DefaultsSource } from './service-catalog.rules.js';
import { videosForOfferings, type VideoView } from './service-video.service.js';
import {
  allowedSpeciesFor,
  catalogUsable,
  checkFees,
  checkPrice,
  customSpeciesAllowed,
  offeringSpeciesFromCatalog,
  type FeeInput,
} from './partner-services.rules.js';
import { PARTNER_ROLES, type PartnerRole } from './partner-roles.js';
import { imageUrl, type EditableText, type ImageView } from './service-gallery.rules.js';
import { checkModeForType, normalizePetSpecies, type DeliveryMode } from './service-modes.rules.js';
import { normalizeDescription } from './rich-description.rules.js';

export const MAX_PARTNER_OFFERINGS = 40;

export type ServiceResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; httpStatus: number; code: string; message: string };

const fail = (httpStatus: number, code: string, message: string): ServiceResult<never> => ({
  ok: false,
  httpStatus,
  code,
  message,
});

export type Ctx = {
  role: PartnerRole;
  profileId: string;
  active: boolean;
  editable: boolean;
  allowedSpecies: string[];
};

/** The partner's primary (broadest) profile, derived from the database. */
export async function contextFor(userId: string): Promise<Ctx | null> {
  const prisma = getPrisma();
  const [doctor, tech, worker] = await Promise.all([
    prisma.doctorProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
    prisma.aiTechnicianProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
    prisma.healthWorkerProfile.findUnique({ where: { userId }, select: { id: true, providerStatus: true } }),
  ]);
  const found = [
    doctor && { role: 'DOCTOR' as PartnerRole, id: doctor.id, status: doctor.providerStatus },
    tech && { role: 'AI_TECHNICIAN' as PartnerRole, id: tech.id, status: tech.providerStatus },
    worker && { role: 'HEALTH_WORKER' as PartnerRole, id: worker.id, status: worker.providerStatus },
  ].filter(Boolean) as { role: PartnerRole; id: string; status: string }[];
  const primary = PARTNER_ROLES.map((r) => found.find((f) => f.role === r)).find(Boolean);
  if (!primary) return null;

  let activeSpecies: string[] = [];
  if (primary.role === 'DOCTOR') {
    const tracks = await tracksOfDoctor(primary.id);
    activeSpecies = tracks
      .filter((t) => t.status === 'ACTIVE' || (primary.status === 'PENDING_VERIFICATION' && t.status === 'PENDING_VERIFICATION'))
      .map((t) => ({ CATTLE_GOAT: 'cattle_goat', POULTRY_DUCK: 'poultry_duck', PET: 'pet' })[t.kind as DoctorTrackKey]);
    // Approved pet species (cat, dog, ...) are allowed on top of the 'pet' track itself.
    for (const t of tracks) if ((t.status === 'ACTIVE' || (primary.status === 'PENDING_VERIFICATION' && t.status === 'PENDING_VERIFICATION')) && t.kind === 'PET') activeSpecies.push(...normalizePetSpecies(t.petSpecies));
  }
  return {
    role: primary.role,
    profileId: primary.id,
    active: primary.status === 'ACTIVE',
    editable: primary.status === 'ACTIVE' || primary.status === 'PENDING_VERIFICATION',
    allowedSpecies: allowedSpeciesFor(primary.role, activeSpecies),
  };
}

export type OfferingView = {
  id: string;
  title: string;
  description: string | null;
  mode: string;
  priceBdt: number;
  durationMinutes: number | null;
  species: string[];
  isActive: boolean;
  isCustom: boolean;
  catalogId: string | null;
  approval: 'PENDING' | 'APPROVED' | 'REJECTED';
  approvalNote: string | null;
  includes: string[];
  images: ImageView[];
  /** Edited wording waiting for admin; the live text above keeps showing until it is approved. */
  pendingEdit: EditableText | null;
  pendingEditNote: string | null;
  ratingAvg: number;
  ratingCount: number;
  /** Own clip (with processing/approval state), if any. */
  video: VideoView | null;
  /** Admin defaults for this service; shown to customers wherever the provider has no content of their own. */
  defaults: { images: string[]; hasVideo: boolean; videoDurationSec: number | null; description: string | null; includes: string[] } | null;
  inherits: { description: boolean; includes: boolean; images: boolean; video: boolean };
};

export type CatalogView = {
  id: string;
  titleBn: string;
  description: string | null;
  category: string;
  mode: string;
  species: string[];
  minPriceBdt: number | null;
  maxPriceBdt: number | null;
  suggestedDurationMinutes: number | null;
  alreadyAdded: boolean;
  includes: string[];
  coverUrl: string | null;
  hasVideo: boolean;
};

export type FeesView = {
  onlineFeeBdt: number | null;
  emergencyFeeBdt: number | null;
  visitFeeBdt: number | null;
  acceptsOnlineConsultation: boolean;
  acceptsEmergency: boolean;
};

const num = (v: { toString(): string } | null) => (v === null ? null : Number(v.toString()));

function toOffering(r: {
  id: string;
  title: string;
  description: string | null;
  mode: ProviderServiceMode;
  priceBdt: { toString(): string };
  durationMinutes: number | null;
  species: string[];
  isActive: boolean;
  catalogId: string | null;
  approval: OfferingApproval;
  approvalNote: string | null;
  includes: string[];
  pendingEdit: unknown;
  pendingEditNote: string | null;
  ratingAvg: { toString(): string };
  ratingCount: number;
}, images: ImageView[] = [], defaults: DefaultsSource | null = null, video: VideoView | null = null): OfferingView {
  const eff = effectiveContent(
    {
      description: r.description,
      includes: r.includes,
      images: images.filter((i) => i.approval === 'APPROVED').map((i) => i.url),
      video: video && video.approval === 'APPROVED' && video.status === 'READY' ? { assetId: video.assetId, durationSec: video.durationSec, ready: true } : null,
    },
    defaults,
  );
  return {
    id: r.id,
    title: r.title,
    description: eff.description,
    mode: r.mode,
    priceBdt: Number(r.priceBdt.toString()),
    durationMinutes: r.durationMinutes,
    species: r.species,
    isActive: r.isActive,
    isCustom: r.catalogId === null,
    catalogId: r.catalogId,
    approval: r.approval,
    approvalNote: r.approvalNote,
    includes: eff.includes,
    images,
    pendingEdit: (r.pendingEdit as EditableText | null) ?? null,
    pendingEditNote: r.pendingEditNote,
    ratingAvg: Number(r.ratingAvg.toString()),
    ratingCount: r.ratingCount,
    video,
    defaults: defaults
      ? {
          images: defaults.images,
          hasVideo: !!defaults.video?.ready,
          videoDurationSec: defaults.video?.durationSec ?? null,
          description: defaults.description,
          includes: defaults.includes,
        }
      : null,
    inherits: eff.inherits,
  };
}

async function feesOf(ctx: Ctx): Promise<FeesView | null> {
  if (ctx.role !== 'DOCTOR') return null;
  const d = await getPrisma().doctorProfile.findUnique({
    where: { id: ctx.profileId },
    select: {
      onlineFeeBdt: true,
      emergencyFeeBdt: true,
      visitFeeBdt: true,
      acceptsOnlineConsultation: true,
      acceptsEmergency: true,
    },
  });
  if (!d) return null;
  return {
    onlineFeeBdt: num(d.onlineFeeBdt),
    emergencyFeeBdt: num(d.emergencyFeeBdt),
    visitFeeBdt: num(d.visitFeeBdt),
    acceptsOnlineConsultation: d.acceptsOnlineConsultation,
    acceptsEmergency: d.acceptsEmergency,
  };
}

export async function getServiceSetup(userId: string): Promise<
  ServiceResult<{
    role: PartnerRole;
    profileActive: boolean;
    allowedSpecies: string[];
    maxOfferings: number;
    fees: FeesView | null;
    offerings: OfferingView[];
    catalog: CatalogView[];
  }>
> {
  const prisma = getPrisma();
  const ctx = await contextFor(userId);
  if (!ctx) return fail(409, 'NO_PROFILE', 'আগে সেবাদাতা হিসেবে আবেদন করুন।');

  const [offerings, catalog] = await Promise.all([
    prisma.providerServiceOffering.findMany({
      where: { kind: ctx.role as ProviderKind, providerId: ctx.profileId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.serviceCatalogItem.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
  ]);
  const imageRows = await prisma.providerServiceImage.findMany({
    where: { offeringId: { in: offerings.map((o) => o.id) } },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  const imagesBy = new Map<string, ImageView[]>();
  for (const im of imageRows) {
    const list = imagesBy.get(im.offeringId) ?? [];
    list.push({
      id: im.id,
      url: imageUrl(im.uploadedFileId),
      isCover: im.isCover,
      approval: im.approval,
      approvalNote: im.approvalNote,
    });
    imagesBy.set(im.offeringId, list);
  }
  const catalogDefaults = await loadCatalogDefaults([...offerings.map((o) => o.catalogId ?? ''), ...catalog.map((c) => c.id)]);
  const videos = await videosForOfferings(offerings.map((o) => o.id));
  const added = new Set(offerings.map((o) => o.catalogId).filter(Boolean));
  const usable = catalog
    .map((c) => ({
      row: c,
      lite: {
        providerKinds: c.providerKinds as string[],
        species: c.species,
        minPriceBdt: num(c.minPriceBdt),
        maxPriceBdt: num(c.maxPriceBdt),
        isActive: c.isActive,
      },
    }))
    .filter((c) => catalogUsable(c.lite, ctx.role, ctx.allowedSpecies));

  return {
    ok: true,
    data: {
      role: ctx.role,
      profileActive: ctx.active,
      allowedSpecies: ctx.allowedSpecies,
      maxOfferings: MAX_PARTNER_OFFERINGS,
      fees: await feesOf(ctx),
      offerings: offerings.map((o) =>
        toOffering(o, imagesBy.get(o.id) ?? [], o.catalogId ? catalogDefaults.get(o.catalogId) ?? null : null, videos.get(o.id) ?? null),
      ),
      catalog: usable.map(({ row, lite }) => ({
        id: row.id,
        titleBn: row.titleBn,
        description: row.description,
        category: row.category,
        mode: row.mode,
        species: offeringSpeciesFromCatalog(lite, ctx.allowedSpecies),
        minPriceBdt: lite.minPriceBdt,
        maxPriceBdt: lite.maxPriceBdt,
        suggestedDurationMinutes: row.suggestedDurationMinutes,
        alreadyAdded: added.has(row.id),
        includes: row.includes,
        coverUrl: catalogDefaults.get(row.id)?.images[0] ?? null,
        hasVideo: !!catalogDefaults.get(row.id)?.video,
      })),
    },
  };
}

export async function guardWrite(userId: string): Promise<ServiceResult<Ctx>> {
  const ctx = await contextFor(userId);
  if (!ctx) return fail(409, 'NO_PROFILE', 'আগে সেবাদাতা হিসেবে আবেদন করুন।');
  if (!ctx.editable) return fail(409, 'NOT_EDITABLE', 'এই প্রোফাইলে সেবা পরিবর্তন করা যাবে না।');
  return { ok: true, data: ctx };
}

export async function addCatalogOffering(
  userId: string,
  input: { catalogId: string; priceBdt: number; durationMinutes?: number | undefined; isActive: boolean },
): Promise<ServiceResult<null>> {
  const g = await guardWrite(userId);
  if (!g.ok) return g;
  const ctx = g.data;
  const prisma = getPrisma();

  const item = await prisma.serviceCatalogItem.findUnique({ where: { id: input.catalogId } });
  const lite = item && {
    providerKinds: item.providerKinds as string[],
    species: item.species,
    minPriceBdt: num(item.minPriceBdt),
    maxPriceBdt: num(item.maxPriceBdt),
    isActive: item.isActive,
  };
  if (!item || !lite || !catalogUsable(lite, ctx.role, ctx.allowedSpecies)) {
    return fail(404, 'CATALOG_NOT_AVAILABLE', 'এই সেবা আপনার জন্য প্রযোজ্য নয়।');
  }
  const modeCheck = checkModeForType(item.category, item.mode as DeliveryMode);
  if (!modeCheck.ok) return fail(422, modeCheck.code, modeCheck.message);
  const price = checkPrice(lite, input.priceBdt);
  if (!price.ok) return fail(422, 'PRICE_OUT_OF_RANGE', price.message);

  const where = { kind: ctx.role as ProviderKind, providerId: ctx.profileId };
  if (await prisma.providerServiceOffering.findFirst({ where: { ...where, catalogId: item.id }, select: { id: true } })) {
    return fail(409, 'ALREADY_ADDED', 'এই সেবা আগেই যোগ করা হয়েছে।');
  }
  const count = await prisma.providerServiceOffering.count({ where });
  if (count >= MAX_PARTNER_OFFERINGS) {
    return fail(409, 'OFFERING_LIMIT', `সর্বোচ্চ ${MAX_PARTNER_OFFERINGS}টি সেবা রাখা যাবে।`);
  }
  await prisma.$transaction(async (tx) => {
    const offering = await tx.providerServiceOffering.create({
    data: {
      ...where,
      title: item.titleBn,
      // Null = inherit the admin's default description/includes/media until the provider customises them.
      description: null,
      mode: item.mode,
      priceBdt: input.priceBdt,
      durationMinutes: input.durationMinutes ?? item.suggestedDurationMinutes,
      species: offeringSpeciesFromCatalog(lite, ctx.allowedSpecies),
      isActive: input.isActive,
      sortOrder: count,
      catalogId: item.id,
      approval: OfferingApproval.PENDING,
    },
    });
    if (ctx.role === 'DOCTOR') await notifyDoctorSubmission(tx, 'service', offering.id);
    else await notifyProviderServiceSubmission(tx, ctx.role, offering.id);
  });
  return { ok: true, data: null };
}

export async function addCustomOffering(
  userId: string,
  input: {
    title: string;
    description?: string | undefined;
    mode: ProviderServiceMode;
    priceBdt: number;
    durationMinutes?: number | undefined;
    species: string[];
  },
): Promise<ServiceResult<null>> {
  const g = await guardWrite(userId);
  if (!g.ok) return g;
  const ctx = g.data;
  const desc = normalizeDescription(input.description);
  if (!desc.ok) return fail(422, 'DESCRIPTION_INVALID', desc.message);
  const retired = checkModeForType('CONSULTATION', input.mode as DeliveryMode);
  if (!retired.ok && retired.code === 'MODE_RETIRED') return fail(422, 'MODE_RETIRED', retired.message);
  // Custom doctor services have no stored clinical category. Keep them on-site for admin review.
  if (ctx.role === 'DOCTOR' && input.mode !== 'HOME_VISIT') {
    return fail(422, 'CATALOG_REQUIRED', 'অনলাইন সেবার জন্য ক্যাটালগ ব্যবহার করুন। নিজস্ব সেবা শুধু হোম ভিজিট হিসেবে জমা দিন।');
  }
  const sp = customSpeciesAllowed(input.species, ctx.allowedSpecies);
  if (!sp.ok) return fail(422, 'SPECIES_NOT_ALLOWED', sp.message);

  const prisma = getPrisma();
  const where = { kind: ctx.role as ProviderKind, providerId: ctx.profileId };
  const count = await prisma.providerServiceOffering.count({ where });
  if (count >= MAX_PARTNER_OFFERINGS) {
    return fail(409, 'OFFERING_LIMIT', `সর্বোচ্চ ${MAX_PARTNER_OFFERINGS}টি সেবা রাখা যাবে।`);
  }
  await prisma.$transaction(async (tx) => {
    const offering = await tx.providerServiceOffering.create({
    data: {
      ...where,
      title: input.title,
      description: desc.html,
      mode: input.mode,
      priceBdt: input.priceBdt,
      durationMinutes: input.durationMinutes ?? null,
      species: input.species,
      isActive: true,
      sortOrder: count,
      catalogId: null,
      approval: OfferingApproval.PENDING,
    },
    });
    if (ctx.role === 'DOCTOR') await notifyDoctorSubmission(tx, 'service', offering.id);
    else await notifyProviderServiceSubmission(tx, ctx.role, offering.id);
  });
  return { ok: true, data: null };
}

export async function updateOffering(
  userId: string,
  id: string,
  patch: {
    priceBdt?: number | undefined;
    durationMinutes?: number | undefined;
    isActive?: boolean | undefined;
  },
): Promise<ServiceResult<null>> {
  const g = await guardWrite(userId);
  if (!g.ok) return g;
  const ctx = g.data;
  const prisma = getPrisma();
  const row = await prisma.providerServiceOffering.findFirst({
    where: { id, kind: ctx.role as ProviderKind, providerId: ctx.profileId },
  });
  if (!row) return fail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');

  if (patch.priceBdt !== undefined && row.catalogId) {
    const item = await prisma.serviceCatalogItem.findUnique({ where: { id: row.catalogId } });
    if (item) {
      const price = checkPrice({ minPriceBdt: num(item.minPriceBdt), maxPriceBdt: num(item.maxPriceBdt) }, patch.priceBdt);
      if (!price.ok) return fail(422, 'PRICE_OUT_OF_RANGE', price.message);
    }
  }
  // Wording (title / description / includes) goes through service-gallery.service.editOfferingText.
  const prior = row.pendingEdit as unknown as EditableText | null;
  const price = patch.priceBdt ?? prior?.priceBdt ?? Number(row.priceBdt);
  const duration = patch.durationMinutes ?? prior?.durationMinutes ?? row.durationMinutes;
  const active = patch.isActive ?? prior?.isActive ?? row.isActive;
  await prisma.$transaction(async (tx) => {
    if (row.approval !== OfferingApproval.APPROVED) {
      await tx.providerServiceOffering.update({ where: { id }, data: {
        ...(patch.priceBdt !== undefined ? { priceBdt: patch.priceBdt } : {}),
        ...(patch.durationMinutes !== undefined ? { durationMinutes: patch.durationMinutes } : {}),
        ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
        approval: OfferingApproval.PENDING, approvalNote: null,
      } });
      await notifyProviderServiceSubmission(tx, ctx.role, id);
      return;
    }
    // A provider can withdraw availability immediately. Re-enabling and material changes require review.
    const withdraw = patch.isActive === false && row.isActive;
    const proposedActive = withdraw ? false : active;
    const needsReview = price !== Number(row.priceBdt) || duration !== row.durationMinutes || (proposedActive && !row.isActive);
    const next: EditableText = { title: prior?.title ?? row.title, description: prior ? prior.description : row.description,
      includes: prior?.includes ?? row.includes,
      ...(price !== Number(row.priceBdt) ? { priceBdt: price } : {}),
      ...(duration !== row.durationMinutes ? { durationMinutes: duration } : {}),
      ...(proposedActive && !row.isActive ? { isActive: true } : {}),
    };
    const textChanged = next.title !== row.title || next.description !== row.description || JSON.stringify(next.includes) !== JSON.stringify(row.includes);
    await tx.providerServiceOffering.update({ where: { id }, data: {
      ...(withdraw ? { isActive: false } : {}),
      pendingEdit: needsReview || textChanged ? next as unknown as Prisma.InputJsonValue : Prisma.DbNull,
      pendingEditAt: needsReview || textChanged ? new Date() : null, pendingEditNote: null,
    } });
    if (needsReview || textChanged) await notifyProviderServiceSubmission(tx, ctx.role, id, 'media');
    else if (withdraw) await notifyProviderServiceSubmission(tx, ctx.role, id, 'update');
  });
  return { ok: true, data: null };
}

export async function deleteOffering(userId: string, id: string): Promise<ServiceResult<null>> {
  const ctx = await contextFor(userId);
  if (!ctx) return fail(409, 'NO_PROFILE', 'আগে সেবাদাতা হিসেবে আবেদন করুন।');
  const res = await getPrisma().providerServiceOffering.deleteMany({
    where: { id, kind: ctx.role, providerId: ctx.profileId },
  });
  if (res.count === 0) return fail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  return { ok: true, data: null };
}

export async function updateFees(userId: string, patch: FeeInput): Promise<ServiceResult<FeesView | null>> {
  const g = await guardWrite(userId);
  if (!g.ok) return g;
  const ctx = g.data;
  if (ctx.role !== 'DOCTOR') return fail(422, 'DOCTOR_ONLY', 'এই ফি শুধু ডাক্তারদের জন্য।');
  const current = await feesOf(ctx);
  const check = checkFees(current ?? {}, patch);
  if (!check.ok) return fail(422, 'FEE_INVALID', check.message);
  const changed = Object.entries(patch).some(([key, value]) => current?.[key as keyof FeesView] !== value);
  await getPrisma().$transaction(async (tx) => {
    await tx.doctorProfile.update({ where: { id: ctx.profileId }, data: {
      ...(patch.onlineFeeBdt !== undefined ? { onlineFeeBdt: patch.onlineFeeBdt } : {}),
      ...(patch.emergencyFeeBdt !== undefined ? { emergencyFeeBdt: patch.emergencyFeeBdt } : {}),
      ...(patch.visitFeeBdt !== undefined ? { visitFeeBdt: patch.visitFeeBdt } : {}),
      ...(patch.acceptsOnlineConsultation !== undefined
        ? { acceptsOnlineConsultation: patch.acceptsOnlineConsultation }
        : {}),
      ...(patch.acceptsEmergency !== undefined ? { acceptsEmergency: patch.acceptsEmergency } : {}),
    } });
    if (changed) await reopenDoctorProfile(tx, ctx.profileId);
  });
  return { ok: true, data: await feesOf(ctx) };
}

