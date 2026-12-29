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
  catalogGigSpecies,
  catalogUsable,
  checkFees,
  checkPrice,
  customSpeciesAllowed,
  offeringSpeciesFromCatalog,
  speciesLabelBn,
  speciesLabelEn,
  gigSpeciesFor,
  splitSpeciesProposal,
  isGroupCode,
  GROUP_CODE_SPECIES,
  type FeeInput,
} from './partner-services.rules.js';
import { PARTNER_ROLES, type PartnerRole } from './partner-roles.js';
import { imageUrl, normalizeIncludes, type EditableText, type ImageView } from './service-gallery.rules.js';
import { checkModeForType, DOCTOR_CATALOG_MODES, normalizePetSpecies, type DeliveryMode } from './service-modes.rules.js';
import { normalizeDescription } from './rich-description.rules.js';
import { isLegacyGroupOffering } from '../service-flow/doctor-discovery.rules.js';
import { approvedDoctorScopes, resolveOfferingActivationScope } from '../service-flow/doctor-offering-permission.js';

/** A doctor lists every service once per species and delivery mode. */
export const MAX_PARTNER_OFFERINGS = 200;

const DUPLICATE_OFFERING_MESSAGE = 'এই প্রাণীর জন্য এই ধরনের সেবা আগে থেকেই আছে।';

async function hasActiveDoctorDuplicate(
  prisma: Prisma.TransactionClient | ReturnType<typeof getPrisma>,
  providerId: string,
  mode: ProviderServiceMode,
  species: string[],
  /** Home and clinic services repeat per species, so only the same service is a duplicate there. */
  service: { catalogId: string } | { title: string },
) {
  const code = species[0];
  if (!code) return false;
  return !!(await prisma.providerServiceOffering.findFirst({
    where: { providerId, kind: ProviderKind.DOCTOR, mode, isActive: true, archivedAt: null, species: { has: code }, ...(mode === 'ONLINE_CONSULTATION' ? {} : service) },
    select: { id: true },
  }));
}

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
  /** Online only: fee for "call now"; null = same as priceBdt. */
  instantPriceBdt: number | null;
  durationMinutes: number | null;
  species: string[];
  bookingModes: string[];
  isActive: boolean;
  adminHidden: boolean;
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
  /** Legacy group-code offering (species contains a group code): booking is blocked
   *  until the doctor picks fine-grained species via the split endpoint. */
  needsSpeciesSplit: boolean;
  /** Fine-grained species proposed from the doctor's approved tracks; empty = none. */
  suggestedSpecies: string[];
  /** Own clip (with processing/approval state), if any. */
  video: VideoView | null;
  /** Admin defaults for this service; shown to customers wherever the provider has no content of their own. */
  defaults: { images: string[]; hasVideo: boolean; videoDurationSec: number | null; videoAssetId: string | null; description: string | null; includes: string[] } | null;
  inherits: { description: boolean; includes: boolean; images: boolean; video: boolean };
};

/** One exact species a doctor can still price for a catalog service. */
export type SpeciesOption = { code: string; labelBn: string; labelEn: string };

export type CatalogView = {
  /** Doctors only: approved species that have no gig from this item yet. */
  speciesOptions: SpeciesOption[];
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
  images: string[];
  hasVideo: boolean;
  videoDurationSec: number | null;
  videoAssetId: string | null;
};

export type ClinicView = { name: string | null; address: string | null };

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
  instantPriceBdt?: { toString(): string } | null;
  durationMinutes: number | null;
  species: string[];
  bookingModes: string[];
  isActive: boolean;
  adminHidden: boolean;
  catalogId: string | null;
  approval: OfferingApproval;
  approvalNote: string | null;
  includes: string[];
  pendingEdit: unknown;
  pendingEditNote: string | null;
  ratingAvg: { toString(): string };
  ratingCount: number;
}, images: ImageView[] = [], defaults: DefaultsSource | null = null, video: VideoView | null = null, allowedSpecies: readonly string[] = []): OfferingView {
  const eff = effectiveContent(
    {
      description: r.description,
      includes: r.includes,
      images: images.filter((i) => i.approval === 'APPROVED').map((i) => i.url),
      video: video && video.approval === 'APPROVED' && video.status === 'READY' ? { assetId: video.assetId, durationSec: video.durationSec, ready: true } : null,
    },
    defaults,
  );
  const groupCode = r.species.find(isGroupCode);
  return {
    id: r.id,
    title: r.title,
    description: eff.description,
    mode: r.mode,
    priceBdt: Number(r.priceBdt.toString()),
    instantPriceBdt: num(r.instantPriceBdt ?? null),
    durationMinutes: r.durationMinutes,
    species: r.species,
    bookingModes: r.bookingModes,
    isActive: r.isActive,
    adminHidden: r.adminHidden,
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
    // ['pet','cat'] already names its species; only group-only rows need splitting.
    needsSpeciesSplit: !!groupCode && isLegacyGroupOffering(r.species),
    suggestedSpecies: groupCode ? splitSpeciesProposal(groupCode, allowedSpecies) : [],
    video,
    defaults: defaults
      ? {
          images: defaults.images,
          hasVideo: !!defaults.video?.ready,
          videoDurationSec: defaults.video?.durationSec ?? null,
          videoAssetId: defaults.video?.ready ? defaults.video.assetId : null,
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

async function clinicOf(doctorId: string): Promise<ClinicView> {
  const d = await getPrisma().doctorProfile.findUnique({ where: { id: doctorId }, select: { clinicName: true, clinicAddress: true } });
  return { name: d?.clinicName ?? null, address: d?.clinicAddress ?? null };
}

export async function saveClinic(userId: string, input: { name: string | null; address: string }): Promise<ServiceResult<null>> {
  const g = await guardWrite(userId);
  if (!g.ok) return g;
  if (g.data.role !== 'DOCTOR') return fail(403, 'DOCTOR_ONLY', 'শুধু ডাক্তারদের জন্য।');
  await getPrisma().doctorProfile.update({
    where: { id: g.data.profileId }, data: { clinicName: input.name || null, clinicAddress: input.address },
  });
  return { ok: true, data: null };
}

const INSTANT_FEE_MESSAGE = 'আলাদা "এখনই কল" ফি শুধু অনলাইন কনসালটেশনে দেওয়া যায়।';
const CLINIC_ADDRESS_MESSAGE = 'ক্লিনিক সার্ভিস যোগ করার আগে চেম্বারের ঠিকানা দিন।';

export async function getServiceSetup(userId: string): Promise<
  ServiceResult<{
    role: PartnerRole;
    profileActive: boolean;
    allowedSpecies: string[];
    /** Doctors only: every species that can carry its own gig and fee. */
    gigSpecies: SpeciesOption[];
    maxOfferings: number;
    fees: FeesView | null;
    instantPermission: boolean;
    /** Doctors only: the chamber used by clinic services. */
    clinic: ClinicView | null;
    offerings: OfferingView[];
    catalog: CatalogView[];
  }>
> {
  const prisma = getPrisma();
  const ctx = await contextFor(userId);
  if (!ctx) return fail(409, 'NO_PROFILE', 'আগে সেবাদাতা হিসেবে আবেদন করুন।');

  const [offerings, catalog] = await Promise.all([
    prisma.providerServiceOffering.findMany({
      where: { kind: ctx.role as ProviderKind, providerId: ctx.profileId, archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.serviceCatalogItem.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
  ]);
  const presence =
    ctx.role === 'DOCTOR'
      ? await prisma.providerPresence.findUnique({
          where: { kind_providerId: { kind: 'DOCTOR', providerId: ctx.profileId } },
          select: { instantPermission: true },
        })
      : null;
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
  const isDoctor = ctx.role === 'DOCTOR';
  const option = (code: string): SpeciesOption => ({ code, labelBn: speciesLabelBn(code), labelEn: speciesLabelEn(code) });
  // A doctor prices the same catalog service once per species.
  const openSpecies = (item: { id: string; species: string[] }) => isDoctor
    ? catalogGigSpecies(item, ctx.allowedSpecies)
        .filter((s) => !offerings.some((o) => o.catalogId === item.id && o.species.includes(s)))
    : [];
  const usable = catalog
    .filter((c) => !isDoctor || DOCTOR_CATALOG_MODES.includes(c.mode as DeliveryMode))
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
      gigSpecies: isDoctor ? gigSpeciesFor(ctx.allowedSpecies).map(option) : [],
      maxOfferings: MAX_PARTNER_OFFERINGS,
      fees: await feesOf(ctx),
      instantPermission: presence?.instantPermission ?? false,
      clinic: isDoctor ? await clinicOf(ctx.profileId) : null,
      offerings: offerings.map((o) =>
        toOffering(o, imagesBy.get(o.id) ?? [], o.catalogId ? catalogDefaults.get(o.catalogId) ?? null : null, videos.get(o.id) ?? null, ctx.allowedSpecies),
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
        speciesOptions: openSpecies(row).map(option),
        alreadyAdded: isDoctor ? openSpecies(row).length === 0 : added.has(row.id),
        includes: row.includes,
        coverUrl: catalogDefaults.get(row.id)?.images[0] ?? null,
        images: catalogDefaults.get(row.id)?.images ?? [],
        hasVideo: !!catalogDefaults.get(row.id)?.video?.ready,
        videoDurationSec: catalogDefaults.get(row.id)?.video?.durationSec ?? null,
        videoAssetId: catalogDefaults.get(row.id)?.video?.ready ? catalogDefaults.get(row.id)!.video!.assetId : null,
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

/** Pre-booking is every online gig's right; INSTANT needs the admin's per-doctor permission. */
async function checkBookingModes(ctx: Ctx, mode: ProviderServiceMode, bookingModes: string[]): Promise<ServiceResult<null>> {
  const prisma = getPrisma();
  if (mode !== 'ONLINE_CONSULTATION') {
    return fail(422, 'BOOKING_MODES_NOT_ALLOWED', 'এই সেবায় পরামর্শ-মোড পরিবর্তন করা যাবে না।');
  }
  const bad = bookingModes.filter((m) => m !== 'SCHEDULED' && m !== 'INSTANT');
  if (bad.length > 0 || bookingModes.length === 0) {
    return fail(422, 'INVALID_BOOKING_MODES', 'ভুল পরামর্শ-মোড।');
  }
  if (bookingModes.includes('INSTANT')) {
    if (ctx.role !== 'DOCTOR') {
      return fail(409, 'INSTANT_NOT_GRANTED', 'ইনস্ট্যান্ট কলের জন্য অ্যাডমিনের অনুমতি লাগবে।');
    }
    const [pres, dr] = await Promise.all([
      prisma.providerPresence.findUnique({
        where: { kind_providerId: { kind: 'DOCTOR', providerId: ctx.profileId } },
        select: { instantPermission: true, emergencyEnabled: true },
      }),
      prisma.doctorProfile.findUnique({ where: { id: ctx.profileId }, select: { acceptsEmergency: true } }),
    ]);
    if (!pres?.instantPermission) {
      return fail(409, 'INSTANT_NOT_GRANTED', 'ইনস্ট্যান্ট কলের জন্য অ্যাডমিনের অনুমতি লাগবে।');
    }
    if (!pres.emergencyEnabled || !dr?.acceptsEmergency) {
      return fail(409, 'INSTANT_NOT_READY', 'ইনস্ট্যান্ট কল চালু করতে জরুরি সেবা চালু থাকতে হবে।');
    }
  }
  return { ok: true, data: null };
}

export async function addCatalogOffering(
  userId: string,
  input: { catalogId: string; priceBdt: number; instantPriceBdt?: number | undefined; durationMinutes?: number | undefined; isActive: boolean; description?: string | null | undefined; includes?: string[] | undefined; species?: string | undefined; bookingModes?: string[] | undefined },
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
  if (ctx.role === 'DOCTOR' && !DOCTOR_CATALOG_MODES.includes(item.mode as DeliveryMode)) {
    return fail(422, 'MODE_RETIRED', 'অনলাইন কনসালটেশন, হোম ভিজিট বা ক্লিনিক সার্ভিস থেকে বেছে নিন।');
  }
  const modeCheck = checkModeForType(item.category, item.mode as DeliveryMode);
  if (!modeCheck.ok) return fail(422, modeCheck.code, modeCheck.message);
  const description = normalizeDescription(input.description);
  if (!description.ok) return fail(422, 'DESCRIPTION_INVALID', description.message);
  const includes = normalizeIncludes(input.includes);
  if (!includes.ok) return fail(422, 'INCLUDES_INVALID', includes.message);
  const price = checkPrice(lite, input.priceBdt);
  if (!price.ok) return fail(422, 'PRICE_OUT_OF_RANGE', price.message);
  if (ctx.role === 'DOCTOR' && input.priceBdt <= 0) return fail(422, 'PRICE_OUT_OF_RANGE', 'ফি ০ টাকার বেশি দিন।');
  if (input.instantPriceBdt !== undefined) {
    if (item.mode !== 'ONLINE_CONSULTATION') return fail(422, 'INSTANT_FEE_NOT_ALLOWED', INSTANT_FEE_MESSAGE);
    const instant = checkPrice(lite, input.instantPriceBdt);
    if (!instant.ok) return fail(422, 'PRICE_OUT_OF_RANGE', instant.message);
  }
  if (item.mode === 'CLINIC_VISIT' && ctx.role === 'DOCTOR' && !(await clinicOf(ctx.profileId)).address) {
    return fail(422, 'CLINIC_ADDRESS_REQUIRED', CLINIC_ADDRESS_MESSAGE);
  }
  if (input.bookingModes !== undefined) {
    const modes = await checkBookingModes(ctx, item.mode, input.bookingModes);
    if (!modes.ok) return modes;
  }
  const gigSpecies = catalogGigSpecies(lite, ctx.allowedSpecies);
  const selectedSpecies = input.species ? [input.species]
    : ctx.role === 'DOCTOR' && gigSpecies.length === 1 ? gigSpecies
    : offeringSpeciesFromCatalog(lite, ctx.allowedSpecies);
  if (ctx.role === 'DOCTOR' && selectedSpecies.length !== 1) {
    return fail(422, 'SPECIES_REQUIRED', 'ডাক্তারের প্রতিটি সেবার জন্য একটি প্রাণী বেছে নিন।');
  }
  // Design 3.1: doctor offerings must carry exactly one *fine-grained* species
  // code. Group codes (cattle_goat / poultry_duck / pet) are not bookable
  // catalog species and would silently break booking (P8).
  if (ctx.role === 'DOCTOR' && (GROUP_CODE_SPECIES as readonly string[]).includes(selectedSpecies[0] ?? '')) {
    return fail(422, 'SPECIES_GROUP_NOT_ALLOWED', 'শুধু নির্দিষ্ট প্রজাতির জন্য সেবা যোগ করা যাবে, গ্রুপ-কোড নয়।');
  }
  // The app only lists approved species; the server decides.
  if (ctx.role === 'DOCTOR' && !gigSpecies.includes(selectedSpecies[0] ?? '')) {
    return fail(422, 'SPECIES_NOT_APPROVED', 'এই প্রজাতির চিকিৎসায় আপনার অনুমোদন নেই, অথবা সেবাটি এই প্রজাতির জন্য নয়।');
  }
  if (ctx.role === 'DOCTOR' && await hasActiveDoctorDuplicate(prisma, ctx.profileId, item.mode, selectedSpecies, { catalogId: item.id })) {
    return fail(409, 'DUPLICATE_OFFERING', DUPLICATE_OFFERING_MESSAGE);
  }

  const where = { kind: ctx.role as ProviderKind, providerId: ctx.profileId };
  const live = { ...where, archivedAt: null };
  if (await prisma.providerServiceOffering.findFirst({ where: { ...live, catalogId: item.id,
    ...(ctx.role === 'DOCTOR' ? { species: { has: selectedSpecies[0]! } } : {}) }, select: { id: true } })) {
    return fail(409, 'ALREADY_ADDED', 'এই সেবা আগেই যোগ করা হয়েছে।');
  }
  const count = await prisma.providerServiceOffering.count({ where: live });
  if (count >= MAX_PARTNER_OFFERINGS) {
    return fail(409, 'OFFERING_LIMIT', `সর্বোচ্চ ${MAX_PARTNER_OFFERINGS}টি সেবা রাখা যাবে।`);
  }
  await prisma.$transaction(async (tx) => {
    const offering = await tx.providerServiceOffering.create({
      data: {
      ...where,
      title: ctx.role === 'DOCTOR' && item.mode === 'ONLINE_CONSULTATION'
        ? `${speciesLabelBn(selectedSpecies[0]!)} — অনলাইন পরামর্শ`
        : item.titleBn,
      // Empty fields inherit catalog defaults until customized.
      description: description.html,
      includes: includes.value,
      mode: item.mode,
      priceBdt: input.priceBdt,
      ...(input.instantPriceBdt !== undefined ? { instantPriceBdt: input.instantPriceBdt } : {}),
      durationMinutes: input.durationMinutes ?? item.suggestedDurationMinutes ?? null,
      species: selectedSpecies,
      ...(input.bookingModes !== undefined ? { bookingModes: input.bookingModes } : {}),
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
  if (ctx.role === 'DOCTOR' && input.mode !== 'HOME_VISIT' && input.mode !== 'CLINIC_VISIT') {
    return fail(422, 'CATALOG_REQUIRED', 'অনলাইন সেবার জন্য ক্যাটালগ ব্যবহার করুন। নিজস্ব সেবা হোম ভিজিট বা ক্লিনিক সার্ভিস হিসেবে জমা দিন।');
  }
  if (ctx.role === 'DOCTOR' && input.mode === 'CLINIC_VISIT' && !(await clinicOf(ctx.profileId)).address) {
    return fail(422, 'CLINIC_ADDRESS_REQUIRED', CLINIC_ADDRESS_MESSAGE);
  }
  const sp = customSpeciesAllowed(input.species,
    ctx.role === 'DOCTOR' ? gigSpeciesFor(ctx.allowedSpecies) : ctx.allowedSpecies);
  if (!sp.ok) return fail(422, 'SPECIES_NOT_ALLOWED', sp.message);

  const prisma = getPrisma();
  const where = { kind: ctx.role as ProviderKind, providerId: ctx.profileId };
  const species = [...new Set(input.species)];
  if (ctx.role === 'DOCTOR' && species.length !== 1) {
    return fail(422, 'SPECIES_REQUIRED', 'ডাক্তারের প্রতিটি সেবার জন্য একটি প্রাণী বেছে নিন।');
  }
  if (ctx.role === 'DOCTOR' && await hasActiveDoctorDuplicate(prisma, ctx.profileId, input.mode, species, { title: input.title })) {
    return fail(409, 'DUPLICATE_OFFERING', DUPLICATE_OFFERING_MESSAGE);
  }
  const count = await prisma.providerServiceOffering.count({ where: { ...where, archivedAt: null } });
  if (count >= MAX_PARTNER_OFFERINGS) {
    return fail(409, 'OFFERING_LIMIT', `সর্বোচ্চ ${MAX_PARTNER_OFFERINGS}টি সেবা রাখা যাবে।`);
  }
  await prisma.$transaction(async (tx) => {
    const offering = await tx.providerServiceOffering.create({ data: {
      ...where,
      title: input.title,
      description: desc.html,
      mode: input.mode,
      priceBdt: input.priceBdt,
      durationMinutes: input.durationMinutes ?? null,
      species,
      isActive: true,
      sortOrder: count,
      catalogId: null,
      approval: OfferingApproval.PENDING,
    } });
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
    instantPriceBdt?: number | undefined;
    durationMinutes?: number | undefined;
    isActive?: boolean | undefined;
    bookingModes?: string[] | undefined;
  },
): Promise<ServiceResult<null>> {
  const g = await guardWrite(userId);
  if (!g.ok) return g;
  const ctx = g.data;
  const prisma = getPrisma();
  const row = await prisma.providerServiceOffering.findFirst({
    where: { id, kind: ctx.role as ProviderKind, providerId: ctx.profileId, archivedAt: null },
  });
  if (!row) return fail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  if (patch.instantPriceBdt !== undefined && row.mode !== 'ONLINE_CONSULTATION') {
    return fail(422, 'INSTANT_FEE_NOT_ALLOWED', INSTANT_FEE_MESSAGE);
  }

  if (patch.bookingModes !== undefined) {
    const modes = await checkBookingModes(ctx, row.mode, patch.bookingModes);
    if (!modes.ok) return modes;
  }

  let resolvedSpecies: string[] | null = null;
  if (patch.isActive === true) {
    if (!ctx.active || row.approval !== OfferingApproval.APPROVED || row.adminHidden) {
      return fail(409, 'SERVICE_BLOCKED', 'এই সেবা চালু করতে অ্যাডমিনের অনুমোদন প্রয়োজন।');
    }
    if (ctx.role === 'DOCTOR') {
      resolvedSpecies = resolveOfferingActivationScope(row.species, await approvedDoctorScopes(ctx.profileId));
      if (!resolvedSpecies) return fail(409, 'SCOPE_NOT_APPROVED', 'এই প্রাণীর সেবা দেওয়ার অনুমোদন সক্রিয় নেই।');
    }
  }

  // Availability is the provider's choice after approval. Keep independent
  // wording and price drafts intact and never override an admin block.
  if (patch.isActive !== undefined && patch.priceBdt === undefined && patch.instantPriceBdt === undefined && patch.durationMinutes === undefined) {
    const prior = row.pendingEdit as unknown as EditableText | null;
    const { isActive: _oldActivation, ...remaining } = prior ?? {};
    const result = await prisma.providerServiceOffering.updateMany({
      where: { id, kind: ctx.role as ProviderKind, providerId: ctx.profileId,
        ...(patch.isActive ? { approval: OfferingApproval.APPROVED, adminHidden: false } : {}) },
      data: { isActive: patch.isActive,
        ...(resolvedSpecies ? { species: resolvedSpecies } : {}),
        ...(patch.bookingModes !== undefined ? { bookingModes: patch.bookingModes } : {}),
        ...(prior && _oldActivation !== undefined ? {
          pendingEdit: remaining as unknown as Prisma.InputJsonValue,
        } : {}) },
    });
    if (!result.count) return fail(409, 'SERVICE_BLOCKED', 'সেবার অবস্থা বদলেছে। আবার হালনাগাদ করুন।');
    return { ok: true, data: null };
  }

  // Booking modes are availability, like isActive: they apply immediately and
  // never touch the review pipeline. Handled separately so the material-change
  // branch below stays focused on wording/price/duration.
  if (patch.bookingModes !== undefined && patch.isActive === undefined &&
      patch.priceBdt === undefined && patch.instantPriceBdt === undefined && patch.durationMinutes === undefined) {
    const result = await prisma.providerServiceOffering.updateMany({
      where: { id, kind: ctx.role as ProviderKind, providerId: ctx.profileId },
      data: { bookingModes: patch.bookingModes },
    });
    if (!result.count) return fail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
    return { ok: true, data: null };
  }

  if ((patch.priceBdt !== undefined || patch.instantPriceBdt !== undefined) && row.catalogId) {
    const item = await prisma.serviceCatalogItem.findUnique({ where: { id: row.catalogId } });
    if (item) {
      for (const value of [patch.priceBdt, patch.instantPriceBdt]) {
        if (value === undefined) continue;
        const price = checkPrice({ minPriceBdt: num(item.minPriceBdt), maxPriceBdt: num(item.maxPriceBdt) }, value);
        if (!price.ok) return fail(422, 'PRICE_OUT_OF_RANGE', price.message);
      }
    }
  }
  // Wording (title / description / includes) goes through service-gallery.service.editOfferingText.
  const prior = row.pendingEdit as unknown as EditableText | null;
  const price = patch.priceBdt ?? prior?.priceBdt ?? Number(row.priceBdt);
  const rowInstant = num(row.instantPriceBdt ?? null);
  const instant = patch.instantPriceBdt ?? prior?.instantPriceBdt ?? rowInstant;
  const instantChanged = instant !== null && instant !== rowInstant;
  const duration = patch.durationMinutes ?? prior?.durationMinutes ?? row.durationMinutes;
  await prisma.$transaction(async (tx) => {
    if (row.approval !== OfferingApproval.APPROVED) {
      await tx.providerServiceOffering.update({ where: { id }, data: {
        ...(patch.priceBdt !== undefined ? { priceBdt: patch.priceBdt } : {}),
        ...(patch.instantPriceBdt !== undefined ? { instantPriceBdt: patch.instantPriceBdt } : {}),
        ...(patch.durationMinutes !== undefined ? { durationMinutes: patch.durationMinutes } : {}),
        ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
        ...(patch.bookingModes !== undefined ? { bookingModes: patch.bookingModes } : {}),
        approval: OfferingApproval.PENDING, approvalNote: null,
      } });
      if (patch.priceBdt !== undefined && patch.priceBdt !== Number(row.priceBdt)) {
        await tx.adminAuditEvent.create({ data: {
          actorUserId: userId, actorRole: ctx.role, action: 'OFFERING_FEE_CHANGE', targetType: 'provider_service_offering', targetId: id,
          beforeJson: { priceBdt: Number(row.priceBdt) }, afterJson: { priceBdt: patch.priceBdt }, reason: 'Provider offering fee update',
        } });
      }
      await notifyProviderServiceSubmission(tx, ctx.role, id);
      return;
    }
    // Material changes require review; availability changes apply immediately.
    const withdraw = patch.isActive === false && row.isActive;
    const needsReview = price !== Number(row.priceBdt) || instantChanged || duration !== row.durationMinutes;
    const next: EditableText = { title: prior?.title ?? row.title, description: prior ? prior.description : row.description,
      includes: prior?.includes ?? row.includes,
      ...(price !== Number(row.priceBdt) ? { priceBdt: price } : {}),
      ...(instantChanged ? { instantPriceBdt: instant } : {}),
      ...(duration !== row.durationMinutes ? { durationMinutes: duration } : {}),
    };
    const textChanged = next.title !== row.title || next.description !== row.description || JSON.stringify(next.includes) !== JSON.stringify(row.includes);
    await tx.providerServiceOffering.update({ where: { id,
      ...(patch.isActive === true ? { adminHidden: false, approval: OfferingApproval.APPROVED } : {}) }, data: {
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(resolvedSpecies ? { species: resolvedSpecies } : {}),
      ...(patch.bookingModes !== undefined ? { bookingModes: patch.bookingModes } : {}),
      pendingEdit: needsReview || textChanged ? next as unknown as Prisma.InputJsonValue : Prisma.DbNull,
      pendingEditAt: needsReview || textChanged ? new Date() : null, pendingEditNote: null,
    } });
    if (needsReview) await tx.adminAuditEvent.create({ data: {
      actorUserId: userId, actorRole: ctx.role, action: 'OFFERING_FEE_CHANGE', targetType: 'provider_service_offering', targetId: id,
      beforeJson: { priceBdt: Number(row.priceBdt), instantPriceBdt: rowInstant, durationMinutes: row.durationMinutes },
      afterJson: { priceBdt: price, instantPriceBdt: instant, durationMinutes: duration }, reason: 'Provider offering fee update',
    } });
    if (needsReview || textChanged) await notifyProviderServiceSubmission(tx, ctx.role, id, 'media');
    else if (withdraw) await notifyProviderServiceSubmission(tx, ctx.role, id, 'update');
  });
  return { ok: true, data: null };
}

export async function deleteOffering(userId: string, id: string): Promise<ServiceResult<null>> {
  const ctx = await contextFor(userId);
  if (!ctx) return fail(409, 'NO_PROFILE', 'আগে সেবাদাতা হিসেবে আবেদন করুন।');
  const prisma = getPrisma();
  const where = { id, kind: ctx.role, providerId: ctx.profileId };
  const offering = await prisma.providerServiceOffering.findFirst({
    where, select: { _count: { select: { serviceRequests: true, reviews: true } } },
  });
  if (!offering) return fail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  // Preserve booking and review history when removing a service from availability.
  if (offering._count.serviceRequests || offering._count.reviews) {
    await prisma.providerServiceOffering.updateMany({ where, data: { isActive: false } });
  } else {
    await prisma.providerServiceOffering.deleteMany({ where });
  }
  return { ok: true, data: null };
}

/**
 * Splits a legacy group-code offering into fine-grained single-species offerings.
 * The chosen species must be a subset of what the doctor is approved for
 * (computed from their tracks — no guessing). One offering per species, same
 * price/modes. The legacy row stays visible to the doctor but is hidden from
 * customers and marked inactive. Running this again is a no-op for species that
 * already have an active offering (idempotent).
 */
export async function splitGroupOffering(
  userId: string,
  id: string,
  species: string[],
): Promise<ServiceResult<{ created: number; skipped: number }>> {
  const g = await guardWrite(userId);
  if (!g.ok) return g;
  const ctx = g.data;
  if (ctx.role !== 'DOCTOR') return fail(403, 'DOCTOR_ONLY', 'শুধু ডাক্তারদের জন্য।');
  const prisma = getPrisma();
  const row = await prisma.providerServiceOffering.findFirst({
    where: { id, kind: ProviderKind.DOCTOR, providerId: ctx.profileId },
  });
  if (!row) return fail(404, 'NOT_FOUND', 'সেবা পাওয়া যায়নি।');
  const groupCodes = row.species.filter(isGroupCode);
  if (groupCodes.length === 0) return fail(409, 'NOT_GROUP_OFFERING', 'এই সেবায় গ্রুপ-কোড নেই।');
  const proposed = new Set(groupCodes.flatMap((gc) => splitSpeciesProposal(gc, ctx.allowedSpecies)));
  const chosen = [...new Set(species)];
  if (chosen.length === 0) return fail(422, 'SPECIES_REQUIRED', 'কমপক্ষে একটি সূক্ষ্ম প্রজাতি বেছে নিন।');
  if (chosen.some((s) => !proposed.has(s))) {
    return fail(422, 'SPECIES_NOT_APPROVED', 'যে প্রজাতির জন্য আপনি অনুমোদিত নন, তা বেছে নেওয়া যাবে না।');
  }
  let created = 0;
  let skipped = 0;
  await prisma.$transaction(async (tx) => {
    for (const code of chosen) {
      const dup = await tx.providerServiceOffering.findFirst({
        where: {
          providerId: ctx.profileId, kind: ProviderKind.DOCTOR, mode: row.mode, isActive: true,
          species: { has: code },
        },
        select: { id: true },
      });
      if (dup) { skipped++; continue; }
      await tx.providerServiceOffering.create({
        data: {
          kind: ProviderKind.DOCTOR, providerId: ctx.profileId,
          title: row.mode === 'ONLINE_CONSULTATION' ? `${speciesLabelBn(code)} — অনলাইন পরামর্শ` : row.title,
          description: row.description,
          mode: row.mode, priceBdt: row.priceBdt, instantPriceBdt: row.instantPriceBdt, durationMinutes: row.durationMinutes,
          species: [code], bookingModes: row.bookingModes,
          isActive: true, adminHidden: false, sortOrder: row.sortOrder,
          catalogId: row.catalogId, approval: OfferingApproval.APPROVED,
          includes: row.includes,
        },
      });
      created++;
    }
    if (created > 0) {
      await tx.providerServiceOffering.updateMany({
        where: { id },
        data: { isActive: false, adminHidden: true, archivedAt: new Date() },
      });
      await tx.adminAuditEvent.create({ data: {
        actorUserId: userId, actorRole: ctx.role, action: 'OFFERING_SPECIES_SPLIT',
        targetType: 'provider_service_offering', targetId: id,
        beforeJson: { species: row.species }, afterJson: { species: chosen },
        reason: 'Group-code offering split into fine-grained species',
      } });
    }
  });
  return { ok: true, data: { created, skipped } };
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

