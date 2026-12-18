import { MobileUploadPurpose, Prisma, UploadedFileStatus } from '../../generated/prisma/index.js';
import { uploadFile } from '../../legacy/web/lib/storage/storage-module.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { notifyDoctorSubmission, notifyDoctorDecision, recordDoctorReview, reopenDoctorProfile } from './doctor-review-notifications.js';
import { guardFields, type GuardOutcome } from '../contact-guard/service.js';
import { scanDeep } from '../contact-guard/detect.js';
import { looksLikeImageMime } from './service-gallery.service.js';

import { getPartnerProfile, savePartnerProfile, type AreaResult } from './partner-area.service.js';
import {
  LINK_KINDS,
  checkLink,
  cleanText,
  completeness,
  normalizeEducation,
  normalizeExperiences,
  normalizeTags,
  normalizeVisibility,
  type EducationItem,
  type ExperienceItem,
  type LinksInput,
  type Visibility,
} from './partner-public-profile.rules.js';

const fileUrl = (id: string | null): string | null => (id ? `/api/mobile/uploads/${id}` : null);
const fail = (httpStatus: number, code: string, message: string): AreaResult<never> => ({ ok: false, httpStatus, code, message });

export type AddressView = {
  districtId: string | null;
  districtName: string | null;
  upazilaId: string | null;
  upazilaName: string | null;
  text: string | null;
};

export type MediaState = { url: string | null; pendingUrl: string | null; status: 'NONE' | 'APPROVED' | 'PENDING' | 'REJECTED'; note: string | null };

export type PublicProfileView = {
  role: string;
  displayName: string | null;
  bio: string | null;
  experienceYears: number | null;
  photo: MediaState;
  cover: MediaState;
  workplaceName: string | null;
  workplaceAddress: string | null;
  /** District + upazila come from the Area master; `text` is the free-text rest of the address. */
  permanentAddress: AddressView;
  presentAddress: AddressView;
  languages: string[];
  specialities: string[];
  experiences: ExperienceItem[];
  education: EducationItem[];
  links: LinksInput;
  visibility: Visibility;
  completeness: { percent: number; missing: string[] };
};

type Row = Awaited<ReturnType<typeof loadRow>>;
const loadRow = (userId: string) => getPrisma().partnerPublicProfile.findUnique({ where: { userId } });

function mediaState(approved: string | null, pending: string | null, note: string | null): MediaState {
  const status = pending ? 'PENDING' : note ? 'REJECTED' : approved ? 'APPROVED' : 'NONE';
  return { url: fileUrl(approved), pendingUrl: fileUrl(pending), status, note };
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const links = (v: unknown): LinksInput => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out = {} as LinksInput;
  for (const k of LINK_KINDS) out[k] = typeof o[k] === 'string' && o[k] ? (o[k] as string) : null;
  return out;
};

type AreaNames = Map<string, string>;
async function areaNames(row: Row): Promise<AreaNames> {
  const ids = [row?.permanentDistrictId, row?.permanentUpazilaId, row?.presentDistrictId, row?.presentUpazilaId].filter((x): x is string => !!x);
  if (!ids.length) return new Map();
  const found = await getPrisma().area.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, nameBn: true } });
  return new Map(found.map((a) => [a.id, a.nameBn?.trim() || a.name]));
}
const addr = (names: AreaNames, d: string | null | undefined, u: string | null | undefined, text: string | null | undefined): AddressView => ({
  districtId: d ?? null,
  districtName: d ? (names.get(d) ?? null) : null,
  upazilaId: u ?? null,
  upazilaName: u ? (names.get(u) ?? null) : null,
  text: text ?? null,
});

function compose(base: { role: string; displayName: string | null; bio: string | null; experienceYears: number | null }, row: Row, names: AreaNames): PublicProfileView {
  const view: PublicProfileView = {
    role: base.role,
    displayName: base.displayName,
    bio: base.bio,
    experienceYears: base.experienceYears,
    photo: mediaState(row?.photoFileId ?? null, row?.pendingPhotoFileId ?? null, row?.photoNote ?? null),
    cover: mediaState(row?.coverFileId ?? null, row?.pendingCoverFileId ?? null, row?.coverNote ?? null),
    workplaceName: row?.workplaceName ?? null,
    workplaceAddress: row?.workplaceAddress ?? null,
    permanentAddress: addr(names, row?.permanentDistrictId, row?.permanentUpazilaId, row?.permanentAddress),
    presentAddress: addr(names, row?.presentDistrictId, row?.presentUpazilaId, row?.presentAddress),
    languages: row?.languages ?? [],
    specialities: row?.specialities ?? [],
    experiences: arr<ExperienceItem>(row?.experiences),
    education: arr<EducationItem>(row?.education),
    links: links(row?.links),
    visibility: normalizeVisibility(row?.visibility),
    completeness: { percent: 0, missing: [] },
  };
  view.completeness = completeness({
    hasPhoto: !!(view.photo.url || view.photo.pendingUrl),
    hasCover: !!(view.cover.url || view.cover.pendingUrl),
    displayName: view.displayName,
    bio: view.bio,
    experienceYears: view.experienceYears,
    workplaceName: view.workplaceName,
    addressFilled: !!(view.permanentAddress.districtId && view.permanentAddress.upazilaId),
    experienceCount: view.experiences.length,
    educationCount: view.education.length,
    languageCount: view.languages.length + view.specialities.length,
    hasLink: LINK_KINDS.some((k) => !!view.links[k]),
  });
  return view;
}

/** The partner's own editable view (shows pending media too). */
export async function getMyPublicProfile(userId: string): Promise<AreaResult<PublicProfileView>> {
  const base = await getPartnerProfile(userId);
  if (!base.ok) return base;
  const row = await loadRow(userId);
  return { ok: true, data: compose(base.data, row, await areaNames(row)) };
}

export type PublicProfileInput = {
  displayName?: string | null;
  bio?: string | null;
  experienceYears?: number | null;
  workplaceName?: string | null;
  workplaceAddress?: string | null;
  permanentAddress?: { districtId?: string | null; upazilaId?: string | null; text?: string | null };
  presentAddress?: { districtId?: string | null; upazilaId?: string | null; text?: string | null };
  languages?: string[];
  specialities?: string[];
  experiences?: Array<Partial<ExperienceItem>>;
  education?: Array<Partial<EducationItem>>;
  links?: Partial<LinksInput>;
  visibility?: Partial<Visibility>;
};

type AddressIn = { districtId?: string | null; upazilaId?: string | null; text?: string | null } | undefined;

/** District + upazila must exist in the Area master and the upazila must belong to the district. */
async function checkAddressPart(
  a: AddressIn,
): Promise<{ ok: true; value: { districtId: string | null; upazilaId: string | null; text: string | null } | null } | { ok: false; message: string }> {
  if (!a) return { ok: true, value: null };
  const districtId = a.districtId?.trim() || null;
  const upazilaId = a.upazilaId?.trim() || null;
  const text = cleanText(a.text, 200);
  if (upazilaId && !districtId) return { ok: false, message: 'আগে জেলা বাছাই করুন।' };
  if (districtId) {
    const ids = [districtId, ...(upazilaId ? [upazilaId] : [])];
    const found = await getPrisma().area.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, type: true, parentId: true } });
    const d = found.find((x) => x.id === districtId);
    if (!d || d.type !== 'DISTRICT') return { ok: false, message: 'জেলা সঠিক নয়।' };
    if (upazilaId) {
      const u = found.find((x) => x.id === upazilaId);
      if (!u || u.type !== 'UPAZILA' || u.parentId !== districtId) return { ok: false, message: 'উপজেলা এই জেলার নয়।' };
    }
  }
  return { ok: true, value: { districtId, upazilaId, text } };
}

export type SaveOutcome = { result: AreaResult<PublicProfileView> } | { blocked: GuardOutcome };

export async function savePublicProfile(
  userId: string, input: PublicProfileInput, adminActor?: { id: string; role: string },
): Promise<SaveOutcome> {
  const exp = normalizeExperiences(input.experiences);
  if (!exp.ok) return { result: fail(422, 'INVALID_PROFILE', exp.message) };
  const edu = normalizeEducation(input.education);
  if (!edu.ok) return { result: fail(422, 'INVALID_PROFILE', edu.message) };

  const lk: Partial<LinksInput> = {};
  if (input.links) {
    for (const kind of LINK_KINDS) {
      if (input.links[kind] === undefined) continue;
      const c = checkLink(kind, input.links[kind]);
      if (!c.ok) return { result: fail(422, 'INVALID_LINK', c.message) };
      lk[kind] = c.value;
    }
  }

  const perm = await checkAddressPart(input.permanentAddress);
  if (!perm.ok) return { result: fail(422, 'INVALID_ADDRESS', perm.message) };
  const pres = await checkAddressPart(input.presentAddress);
  if (!pres.ok) return { result: fail(422, 'INVALID_ADDRESS', pres.message) };

  // Customers must not be able to bypass the app: scan every free-text field.
  const publicFields = {
      displayName: input.displayName,
      bio: input.bio,
      workplaceName: input.workplaceName,
      workplaceAddress: input.workplaceAddress,
      permanentAddress: input.permanentAddress?.text,
      presentAddress: input.presentAddress?.text,
      languages: input.languages,
      specialities: input.specialities,
      experiences: exp.value,
      education: edu.value,
  };
  // Admin corrections must not create strikes against the partner.
  if (adminActor && scanDeep(publicFields).hit) return { result: fail(422, 'CONTACT_INFO_NOT_ALLOWED', 'প্রকাশিত তথ্যে ব্যক্তিগত যোগাযোগের তথ্য দেবেন না।') };
  const blocked = adminActor ? null : await guardFields(userId, 'PROFILE', publicFields,
    { entityType: 'PartnerPublicProfile', entityId: userId });
  if (blocked) return { blocked };

  if (input.displayName !== undefined || input.bio !== undefined || input.experienceYears !== undefined) {
    const r = await savePartnerProfile(userId, {
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.bio !== undefined ? { bio: input.bio } : {}),
      ...(input.experienceYears !== undefined ? { experienceYears: input.experienceYears } : {}),
    });
    if (!r.ok) return { result: r };
  } else {
    const probe = await getPartnerProfile(userId);
    if (!probe.ok) return { result: probe };
  }

  const prev = await loadRow(userId);
  const data: Prisma.PartnerPublicProfileUncheckedUpdateInput = {};
  if (input.workplaceName !== undefined) data.workplaceName = cleanText(input.workplaceName, 120);
  if (input.workplaceAddress !== undefined) data.workplaceAddress = cleanText(input.workplaceAddress, 200);
  if (perm.value) {
    data.permanentDistrictId = perm.value.districtId;
    data.permanentUpazilaId = perm.value.upazilaId;
    data.permanentAddress = perm.value.text;
  }
  if (pres.value) {
    data.presentDistrictId = pres.value.districtId;
    data.presentUpazilaId = pres.value.upazilaId;
    data.presentAddress = pres.value.text;
  }
  const langs = normalizeTags(input.languages);
  if (langs) data.languages = langs;
  const specs = normalizeTags(input.specialities);
  if (specs) data.specialities = specs;
  if (exp.value) data.experiences = exp.value as unknown as Prisma.InputJsonValue;
  if (edu.value) data.education = edu.value as unknown as Prisma.InputJsonValue;
  if (input.links) data.links = { ...links(prev?.links), ...lk } as Prisma.InputJsonValue;
  if (input.visibility) data.visibility = { ...normalizeVisibility(prev?.visibility), ...input.visibility } as Prisma.InputJsonValue;

  const changed = Object.entries(data).some(([key, value]) =>
    JSON.stringify(prev?.[key as keyof NonNullable<Row>] ?? null) !== JSON.stringify(value));
  await getPrisma().$transaction(async (tx) => {
    await tx.partnerPublicProfile.upsert({ where: { userId },
      create: { ...(data as Prisma.PartnerPublicProfileUncheckedCreateInput), userId }, update: data });
    if (adminActor) await tx.adminAuditEvent.create({ data: {
      actorUserId: adminActor.id, actorRole: adminActor.role, action: 'PARTNER_PROFILE_UPDATE',
      targetType: 'partner_public_profile', targetId: userId,
    } });
    if (changed) {
      const doctor = await tx.doctorProfile.findUnique({ where: { userId }, select: { id: true } });
      if (doctor) await reopenDoctorProfile(tx, doctor.id);
    }
  });
  return { result: await getMyPublicProfile(userId) };
}

const UPLOAD_ERRORS: Record<string, { status: number; message: string }> = {
  STORAGE_DISABLED: { status: 503, message: 'এই পরিবেশে ফাইল আপলোড বন্ধ আছে।' },
  STORAGE_NOT_CONFIGURED: { status: 503, message: 'স্টোরেজ কনফিগার করা নেই। প্রশাসককে জানান।' },
  FILE_TOO_LARGE: { status: 413, message: 'ছবি অনেক বড়। ৫ এমবির কম ছবি দিন।' },
  INVALID_TYPE: { status: 415, message: 'শুধু ছবি (JPG/PNG/WebP) দেওয়া যাবে।' },
  DANGEROUS_FILE: { status: 415, message: 'এই ধরনের ফাইল দেওয়া যাবে না।' },
  STORAGE_AUTH_FAILED: { status: 503, message: 'স্টোরেজে প্রবেশাধিকার ব্যর্থ। প্রশাসককে জানান।' },
  STORAGE_UNREACHABLE: { status: 503, message: 'স্টোরেজ সার্ভারে পৌঁছানো যাচ্ছে না। কিছুক্ষণ পরে আবার চেষ্টা করুন।' },
  UPLOAD_FAILED: { status: 503, message: 'আপলোড হয়নি। আবার চেষ্টা করুন।' },
};

export type MediaKind = 'photo' | 'cover';

/** Stores a new photo/cover as "pending"; the previous approved image stays public until an admin approves. */
export async function submitProfileMedia(input: {
  userId: string;
  kind: MediaKind;
  file: { buffer: Buffer; name: string; mime: string | null };
  appBaseUrl: string;
}): Promise<AreaResult<PublicProfileView>> {
  const probe = await getPartnerProfile(input.userId);
  if (!probe.ok) return probe;
  if (!looksLikeImageMime(input.file.mime)) return fail(415, 'INVALID_TYPE', 'শুধু ছবি (JPG/PNG/WebP) দেওয়া যাবে।');
  const up = await uploadFile({
    ownerUserId: input.userId,
    purpose: input.kind === 'photo' ? MobileUploadPurpose.PARTNER_PROFILE_PHOTO : MobileUploadPurpose.PARTNER_PROFILE_COVER,
    originalName: input.file.name,
    declaredMime: input.file.mime,
    fileBuffer: input.file.buffer,
    appBaseUrl: input.appBaseUrl,
  });
  if (up.ok !== true) {
    const e = UPLOAD_ERRORS[String(up.ok)] ?? UPLOAD_ERRORS.UPLOAD_FAILED!;
    return fail(e.status, String(up.ok), e.message);
  }
  const prisma = getPrisma();
  const prev = await loadRow(input.userId);
  const oldPending = input.kind === 'photo' ? prev?.pendingPhotoFileId : prev?.pendingCoverFileId;
  const patch =
    input.kind === 'photo'
      ? { pendingPhotoFileId: up.data.fileId, photoNote: null }
      : { pendingCoverFileId: up.data.fileId, coverNote: null };
  await prisma.$transaction(async (tx) => {
    await tx.partnerPublicProfile.upsert({ where: { userId: input.userId },
      create: { userId: input.userId, mediaSubmittedAt: new Date(), ...patch },
      update: { mediaSubmittedAt: new Date(), ...patch },
    });
    if (await tx.doctorProfile.findUnique({ where: { userId: input.userId }, select: { id: true } })) {
      await notifyDoctorSubmission(tx, 'profile', input.userId);
    }
  });
  // A replaced, never-approved image is dead weight.
  if (oldPending) await prisma.uploadedFile.update({ where: { id: oldPending }, data: { status: UploadedFileStatus.DELETED } }).catch(() => undefined);
  return getMyPublicProfile(input.userId);
}

/** What customers may see: approved media only, hidden sections removed. */
export async function getCustomerFacingProfile(userId: string) {
  const mine = await getMyPublicProfile(userId);
  if (!mine.ok) return mine;
  const v = mine.data;
  const show = v.visibility;
  return {
    ok: true as const,
    data: {
      displayName: v.displayName,
      bio: v.bio,
      experienceYears: v.experienceYears,
      photoUrl: v.photo.url,
      coverUrl: v.cover.url,
      workplaceName: show.workplace ? v.workplaceName : null,
      workplaceAddress: show.workplace ? v.workplaceAddress : null,
      // Customers only see district + upazila (never the free-text street address).
      address: show.address ? { districtName: v.permanentAddress.districtName, upazilaName: v.permanentAddress.upazilaName } : null,
      languages: show.languages ? v.languages : [],
      specialities: show.languages ? v.specialities : [],
      experiences: show.experience ? v.experiences : [],
      education: show.education ? v.education : [],
    },
  };
}

// ───────────────────────── admin moderation ─────────────────────────

export async function adminListPendingMedia(limit: number, offset: number) {
  const prisma = getPrisma();
  const where: Prisma.PartnerPublicProfileWhereInput = { OR: [{ pendingPhotoFileId: { not: null } }, { pendingCoverFileId: { not: null } }] };
  const [rows, total] = await Promise.all([
    prisma.partnerPublicProfile.findMany({
      where,
      orderBy: { mediaSubmittedAt: 'asc' },
      take: limit,
      skip: offset,
      include: {
        user: {
          select: {
            id: true,
            phone: true,
            doctorProfile: { select: { displayName: true } },
            aiTechnicianProfile: { select: { displayName: true } },
            healthWorkerProfile: { select: { displayName: true } },
          },
        },
      },
    }),
    prisma.partnerPublicProfile.count({ where }),
  ]);
  return {
    total,
    rows: rows.map((r) => ({
      userId: r.userId,
      name: r.user.doctorProfile?.displayName ?? r.user.aiTechnicianProfile?.displayName ?? r.user.healthWorkerProfile?.displayName ?? '—',
      phone: r.user.phone,
      role: r.user.doctorProfile ? 'DOCTOR' : r.user.aiTechnicianProfile ? 'AI_TECHNICIAN' : 'HEALTH_WORKER',
      submittedAt: r.mediaSubmittedAt?.toISOString() ?? null,
      photo: { current: fileUrl(r.photoFileId), pending: fileUrl(r.pendingPhotoFileId) },
      cover: { current: fileUrl(r.coverFileId), pending: fileUrl(r.pendingCoverFileId) },
    })),
  };
}

export async function adminDecideMedia(userId: string, kind: MediaKind, action: 'approve' | 'reject', note?: string, reviewerId?: string): Promise<AreaResult<{ done: true }>> {
  const prisma = getPrisma();
  const row = await loadRow(userId);
  const pending = kind === 'photo' ? row?.pendingPhotoFileId : row?.pendingCoverFileId;
  if (!row || !pending) return fail(404, 'NOT_FOUND', 'অনুমোদনের অপেক্ষায় কোনো ছবি নেই।');
  const old = kind === 'photo' ? row.photoFileId : row.coverFileId;
  const updated = await prisma.$transaction(async (tx) => {
    const why = note?.trim() || 'ছবিটি গ্রহণযোগ্য নয়।';
    const data = action === 'approve'
      ? kind === 'photo' ? { photoFileId: pending, pendingPhotoFileId: null, photoNote: null } : { coverFileId: pending, pendingCoverFileId: null, coverNote: null }
      : kind === 'photo' ? { pendingPhotoFileId: null, photoNote: why } : { pendingCoverFileId: null, coverNote: why };
    const result = await tx.partnerPublicProfile.updateMany({ where: {
      userId, ...(kind === 'photo' ? { pendingPhotoFileId: pending } : { pendingCoverFileId: pending }),
    }, data });
    if (!result.count) return false;
    const discarded = action === 'approve' ? old : pending;
    if (discarded) await tx.uploadedFile.update({ where: { id: discarded }, data: { status: UploadedFileStatus.DELETED } });
    const doctor = await tx.doctorProfile.findUnique({ where: { userId }, select: { id: true } });
    if (doctor) {
      if (reviewerId) await recordDoctorReview(tx, reviewerId, 'profile', pending, action);
      await notifyDoctorDecision(tx, userId, 'profile', action, note);
    } else {
      await tx.notification.create({ data: { userId, type: 'SYSTEM', title: 'ছবির যাচাই', body: action === 'approve' ? 'ছবি অনুমোদিত হয়েছে।' : why } });
    }
    return true;
  });
  if (!updated) return fail(409, 'REVIEW_CONFLICT', 'ছবির আবেদন পরিবর্তিত হয়েছে।');
  return { ok: true, data: { done: true } };
}

export async function adminGetPublicProfile(userId: string) {
  return getMyPublicProfile(userId);
}
