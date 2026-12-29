/**
 * Company portal — the bull dossier's child collections.
 *
 * Media, progeny and the timeline are written together through one endpoint because they are one form on one
 * screen. A row-per-request API would let a half-saved dossier exist (photo attached, caption lost, order stale),
 * and the editor would have to reconcile that. Here the payload describes the collection the company wants and the
 * server makes the database match it in one transaction.
 *
 * Replace-all is diffed by row id, not by delete-and-recreate: `SemenBullMedia` ids are what an admin's moderation
 * decision is attached to, and deleting a row to re-add it would silently drop an approval.
 */
import { z } from 'zod';

import type { SvcFail, SvcOk } from './organization.service.js';
import { recordAdminAudit, recordPortalAccess } from './portal-audit.js';
import { bullWhere, noteMissedLookup, semenFail, semenNotFound, type SemenFail, type SemenScope } from './semen-scope.js';
import {
  MobileUploadPurpose,
  SemenBullMediaKind,
  SemenBullMediaRole,
  SemenBullMediaStatus,
  UploadedFileStatus,
} from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { ingestMobileUpload } from '../../legacy/web/lib/storage/upload-service.js';

const fail = semenFail;

/** A dossier the council has already verified is not editable through this route: it needs a change request. */
const EDITABLE_STATUSES = ['DRAFT', 'PENDING_VERIFICATION'];

const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
const nullableNumber = (min: number, max: number) =>
  z.number().finite().min(min).max(max).nullable().optional();
const nullableDate = z.union([z.coerce.date(), z.null()]).optional();

/** Which upload purposes a media row of each kind may point at. The pair is checked, so a video cannot be hidden
 *  behind a photo purpose and skipped by the photo size gate. */
const PURPOSE_FOR_KIND: Record<SemenBullMediaKind, MobileUploadPurpose> = {
  PHOTO: MobileUploadPurpose.SEMEN_BULL_PHOTO,
  VIDEO: MobileUploadPurpose.SEMEN_BULL_VIDEO,
  DOCUMENT: MobileUploadPurpose.SEMEN_BULL_DOCUMENT,
};

// Zod needs literal tuples here: the Prisma client exports each enum as an object, not as an array.
const MEDIA_KINDS = ['PHOTO', 'VIDEO', 'DOCUMENT'] as const;
const MEDIA_ROLES = [
  'COVER',
  'GALLERY',
  'PEDIGREE_CERTIFICATE',
  'HEALTH_CERTIFICATE',
  'GENOMIC_REPORT',
  'OWNERSHIP_PROOF',
  'PROGENY_PROOF',
  'SHOW_AWARD',
] as const;
const EVENT_KINDS = [
  'CALVING',
  'BREEDING',
  'HEALTH_TEST',
  'VACCINATION',
  'EVALUATION',
  'SHOW',
  'AWARD',
  'RELOCATION',
  'NOTE',
] as const;

const mediaRowSchema = z
  .object({
    id: z.string().trim().min(1).max(64).optional(),
    kind: z.enum(MEDIA_KINDS),
    role: z.enum(MEDIA_ROLES),
    uploadedFileId: z.string().trim().min(1).max(64),
    captionBn: nullableText(300),
    captionEn: nullableText(300),
    sortOrder: z.number().int().min(0).max(999).optional(),
    widthPx: z.number().int().min(0).max(20_000).nullable().optional(),
    heightPx: z.number().int().min(0).max(20_000).nullable().optional(),
    sizeBytes: z.number().int().min(0).max(2_000_000_000).nullable().optional(),
    mimeType: nullableText(96),
  })
  .strict();

const progenyRowSchema = z
  .object({
    id: z.string().trim().min(1).max(64).optional(),
    sex: z.enum(['MALE', 'FEMALE', 'UNKNOWN']).optional(),
    code: nullableText(96),
    name: nullableText(160),
    birthDate: nullableDate,
    damTag: nullableText(96),
    ownerName: nullableText(160),
    upazila: nullableText(96),
    district: nullableText(96),
    dailyMilkLitres: nullableNumber(0, 200),
    lactationLitres: nullableNumber(0, 200_000),
    classification: nullableText(96),
    notes: nullableText(600),
    sortOrder: z.number().int().min(0).max(999).optional(),
  })
  .strict();

const eventRowSchema = z
  .object({
    id: z.string().trim().min(1).max(64).optional(),
    kind: z.enum(EVENT_KINDS),
    occurredOn: z.coerce.date(),
    titleBn: z.string().trim().min(1).max(200),
    titleEn: nullableText(200),
    detailBn: nullableText(1000),
    detailEn: nullableText(1000),
    fileId: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .strict();

export const bullDossierSchema = z
  .object({
    media: z.array(mediaRowSchema).max(40).optional(),
    progeny: z.array(progenyRowSchema).max(200).optional(),
    events: z.array(eventRowSchema).max(200).optional(),
  })
  .strict();

export type BullDossierInput = z.infer<typeof bullDossierSchema>;

export interface DossierWriteResult {
  media: number;
  progeny: number;
  events: number;
  removed: number;
}

/**
 * Every uploaded file id in the payload has to be a live upload this organisation is allowed to attach: owned by a
 * member of the organisation, of the matching bull purpose, and not deleted. Anything else is a 422 rather than a
 * silent skip — an attachment that quietly did not save is worse than a refused one.
 */
async function assertFilesAttachable(
  scope: SemenScope,
  rows: readonly { kind: SemenBullMediaKind; uploadedFileId: string }[],
): Promise<SemenFail | null> {
  if (rows.length === 0) return null;
  const prisma = getPrisma();
  const ids = [...new Set(rows.map((r) => r.uploadedFileId))];
  // Membership is read first and turned into an owner-id set: `UploadedFile` has no organisation column, and the
  // alternative — a nested relation filter — would tie this service to a relation name that does not exist.
  const members = await prisma.organizationMember.findMany({
    where: { organizationId: scope.organizationId },
    select: { userId: true },
  });
  const files = await prisma.uploadedFile.findMany({
    where: {
      id: { in: ids },
      status: UploadedFileStatus.ACTIVE,
      ownerUserId: { in: members.map((m) => m.userId) },
    },
    select: { id: true, fileCategory: true },
  });
  const byId = new Map(files.map((f) => [f.id, f.fileCategory]));
  for (const row of rows) {
    const category = byId.get(row.uploadedFileId);
    if (!category) return fail(422, 'FILE_NOT_AVAILABLE', 'সংযুক্ত ফাইলটি পাওয়া যায়নি বা এই প্রতিষ্ঠানের নয়।');
    if (category !== PURPOSE_FOR_KIND[row.kind]) {
      return fail(422, 'FILE_KIND_MISMATCH', 'ফাইলের ধরন ও মিডিয়া ধরন মিলছে না।');
    }
  }
  return null;
}

/**
 * The admin's version of the same gate. An admin has no organisation membership, so the ownership test is "this
 * admin uploaded it, or the bull already carries it" — the second half is what lets an untouched provider dossier
 * be re-saved without the admin owning the company's files.
 */
async function assertAdminFilesAttachable(
  actorUserId: string,
  bullId: string,
  rows: readonly { kind: SemenBullMediaKind; uploadedFileId: string }[],
): Promise<SemenFail | null> {
  if (rows.length === 0) return null;
  const prisma = getPrisma();
  const ids = [...new Set(rows.map((r) => r.uploadedFileId))];
  const [files, attached] = await Promise.all([
    prisma.uploadedFile.findMany({
      where: { id: { in: ids }, status: UploadedFileStatus.ACTIVE },
      select: { id: true, fileCategory: true, ownerUserId: true },
    }),
    prisma.semenBullMedia.findMany({
      where: { bullId, uploadedFileId: { in: ids } },
      select: { uploadedFileId: true },
    }),
  ]);
  const alreadyOnBull = new Set(attached.map((row) => row.uploadedFileId));
  const byId = new Map(files.map((f) => [f.id, f]));
  for (const row of rows) {
    const file = byId.get(row.uploadedFileId);
    if (!file) return fail(422, 'FILE_NOT_AVAILABLE', 'সংযুক্ত ফাইলটি পাওয়া যায়নি।');
    if (file.ownerUserId !== actorUserId && !alreadyOnBull.has(file.id)) {
      return fail(422, 'FILE_NOT_AVAILABLE', 'সংযুক্ত ফাইলটি এই অ্যাডমিনের আপলোড নয়।');
    }
    if (file.fileCategory !== PURPOSE_FOR_KIND[row.kind]) {
      return fail(422, 'FILE_KIND_MISMATCH', 'ফাইলের ধরন ও মিডিয়া ধরন মিলছে না।');
    }
  }
  return null;
}

/** Row ids in the payload that do not belong to this bull. Rejecting them keeps one company from re-labelling
 *  another bull's (or another company's) rows by guessing an id. */
async function assertRowsBelongToBull(
  bullId: string,
  ids: string[],
): Promise<SemenFail | null> {
  if (ids.length === 0) return null;
  const prisma = getPrisma();
  const [media, progeny, events] = await Promise.all([
    prisma.semenBullMedia.count({ where: { id: { in: ids }, bullId } }),
    prisma.semenBullProgeny.count({ where: { id: { in: ids }, bullId } }),
    prisma.semenBullEvent.count({ where: { id: { in: ids }, bullId } }),
  ]);
  return media + progeny + events === ids.length ? null : semenNotFound('রেকর্ড');
}

/**
 * Saves the whole dossier. Absent collection = leave it alone; present collection = make the table match it.
 *
 * The moderation columns are never taken from the client: a company cannot approve its own photo. An existing row
 * keeps its `moderationStatus`/`isPublic`, and a new row starts `DRAFT`/private.
 */
export async function saveBullDossier(
  scope: SemenScope,
  bullId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<DossierWriteResult> | SvcFail> {
  const parsed = bullDossierSchema.safeParse(input);
  if (!parsed.success) {
    return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ডসিয়ারের তথ্য সঠিক নয়।');
  }
  const prisma = getPrisma();
  const bull = await prisma.semenBull.findFirst({
    where: { id: bullId, ...bullWhere(scope) },
    select: { id: true, status: true },
  });
  if (!bull) {
    await noteMissedLookup(scope, 'semenBull', bullId);
    return semenNotFound('ষাঁড়');
  }
  if (!EDITABLE_STATUSES.includes(bull.status)) {
    return fail(409, 'REVIEW_REQUIRED', 'অনুমোদিত ষাঁড়ের ডসিয়ার পরিবর্তনের জন্য অনুমোদন লাগবে।');
  }

  const applied = await applyDossier(bullId, parsed.data, {
    createdByUserId: scope.actorUserId,
    checkFiles: (rows) => assertFilesAttachable(scope, rows),
  });
  if (!applied.ok) return applied;

  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'bulls:dossier',
    rowCount: applied.value.media + applied.value.progeny + applied.value.events,
    ...(request ? { request } : {}),
  });
  return applied;
}

/**
 * The same write for the platform admin's editor.
 *
 * Two differences, both deliberate. There is no `EDITABLE_STATUSES` gate: an admin's edit is the review, so a bull
 * the company may no longer touch is exactly the record an admin opens it for. And the file gate accepts the
 * acting admin's own uploads as well as files already attached to this bull, because re-saving an untouched
 * provider dossier sends every existing file id back and would otherwise be refused for files the admin did not
 * upload.
 */
export async function saveBullDossierAsAdmin(
  actor: { id: string; role: string },
  bullId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<DossierWriteResult> | SvcFail> {
  const parsed = bullDossierSchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid input');
  const bull = await getPrisma().semenBull.findUnique({
    where: { id: bullId },
    select: {
      id: true,
      code: true,
      // The audit row is filed against the bull's own company so the company reads the admin's write in its own
      // change history, the way `SEMEN_BULL_CREATE` already does.
      semenProvider: { select: { organization: { select: { id: true } } } },
    },
  });
  if (!bull) return fail(404, 'NOT_FOUND', 'Bull not found');

  const applied = await applyDossier(bullId, parsed.data, {
    createdByUserId: actor.id,
    checkFiles: (rows) => assertAdminFilesAttachable(actor.id, bullId, rows),
  });
  if (!applied.ok) return applied;

  await recordAdminAudit({
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'SEMEN_BULL_DOSSIER_UPDATE',
    targetType: 'SemenBull',
    targetId: bullId,
    ...(bull.semenProvider.organization
      ? { organizationId: bull.semenProvider.organization.id }
      : {}),
    after: {
      code: bull.code,
      media: applied.value.media,
      progeny: applied.value.progeny,
      events: applied.value.events,
      removed: applied.value.removed,
    },
    ...(request ? { request } : {}),
  });
  return applied;
}

/** The one transaction both callers use: the payload describes the collections, the table is made to match. */
async function applyDossier(
  bullId: string,
  data: BullDossierInput,
  options: {
    createdByUserId: string;
    checkFiles: (rows: readonly { kind: SemenBullMediaKind; uploadedFileId: string }[]) => Promise<SemenFail | null>;
  },
): Promise<SvcOk<DossierWriteResult> | SvcFail> {
  const prisma = getPrisma();
  const media = data.media ?? null;
  const progeny = data.progeny ?? null;
  const events = data.events ?? null;

  const suppliedIds = [
    ...(media ?? []).map((r) => r.id),
    ...(progeny ?? []).map((r) => r.id),
    ...(events ?? []).map((r) => r.id),
  ].filter((id): id is string => typeof id === 'string');
  const foreign = await assertRowsBelongToBull(bullId, suppliedIds);
  if (foreign) return foreign;
  const badFile = await options.checkFiles(media ?? []);
  if (badFile) return badFile;

  // Duplicate file ids on one bull would violate the unique key mid-transaction and roll everything back.
  if (media) {
    const seen = new Set<string>();
    for (const row of media) {
      if (seen.has(row.uploadedFileId)) {
        return fail(422, 'DUPLICATE_FILE', 'একই ফাইল দুবার সংযুক্ত করা যায় না।');
      }
      seen.add(row.uploadedFileId);
    }
    // Exactly one COVER is meaningful; a second one would make which picture leads the card depend on row order.
    if (media.filter((r) => r.role === SemenBullMediaRole.COVER).length > 1) {
      return fail(422, 'MULTIPLE_COVERS', 'শুধু একটি ফাইল কভার হিসেবে রাখা যায়।');
    }
  }

  return prisma.$transaction(async (tx) => {
    let removed = 0;
    if (media) {
      const keep = media.map((r) => r.id).filter((id): id is string => typeof id === 'string');
      removed += keep.length === 0
        ? (await tx.semenBullMedia.deleteMany({ where: { bullId } })).count
        : (await tx.semenBullMedia.deleteMany({ where: { bullId, id: { notIn: keep } } })).count;
      for (const [index, row] of media.entries()) {
        const rowData = {
          kind: row.kind,
          role: row.role,
          captionBn: row.captionBn ?? null,
          captionEn: row.captionEn ?? null,
          sortOrder: row.sortOrder ?? index,
          widthPx: row.widthPx ?? null,
          heightPx: row.heightPx ?? null,
          sizeBytes: row.sizeBytes ?? null,
          mimeType: row.mimeType ?? null,
        };
        if (row.id) {
          await tx.semenBullMedia.update({ where: { id: row.id }, data: rowData });
        } else {
          await tx.semenBullMedia.create({
            data: {
              ...rowData,
              bullId,
              uploadedFileId: row.uploadedFileId,
              moderationStatus: SemenBullMediaStatus.DRAFT,
              isPublic: false,
              createdByUserId: options.createdByUserId,
            },
          });
        }
      }
    }
    if (progeny) {
      const keep = progeny.map((r) => r.id).filter((id): id is string => typeof id === 'string');
      removed += keep.length === 0
        ? (await tx.semenBullProgeny.deleteMany({ where: { bullId } })).count
        : (await tx.semenBullProgeny.deleteMany({ where: { bullId, id: { notIn: keep } } })).count;
      for (const [index, row] of progeny.entries()) {
        const rowData = {
          sex: row.sex ?? 'UNKNOWN',
          code: row.code ?? null,
          name: row.name ?? null,
          birthDate: row.birthDate ?? null,
          damTag: row.damTag ?? null,
          ownerName: row.ownerName ?? null,
          upazila: row.upazila ?? null,
          district: row.district ?? null,
          dailyMilkLitres: row.dailyMilkLitres ?? null,
          lactationLitres: row.lactationLitres ?? null,
          classification: row.classification ?? null,
          notes: row.notes ?? null,
          sortOrder: row.sortOrder ?? index,
        };
        if (row.id) {
          await tx.semenBullProgeny.update({ where: { id: row.id }, data: rowData });
        } else {
          await tx.semenBullProgeny.create({ data: { ...rowData, bullId } });
        }
      }
    }
    if (events) {
      const keep = events.map((r) => r.id).filter((id): id is string => typeof id === 'string');
      removed += keep.length === 0
        ? (await tx.semenBullEvent.deleteMany({ where: { bullId } })).count
        : (await tx.semenBullEvent.deleteMany({ where: { bullId, id: { notIn: keep } } })).count;
      for (const row of events) {
        const rowData = {
          kind: row.kind,
          occurredOn: row.occurredOn,
          titleBn: row.titleBn,
          titleEn: row.titleEn ?? null,
          detailBn: row.detailBn ?? null,
          detailEn: row.detailEn ?? null,
          fileId: row.fileId ?? null,
        };
        if (row.id) {
          await tx.semenBullEvent.update({ where: { id: row.id }, data: rowData });
        } else {
          await tx.semenBullEvent.create({ data: { ...rowData, bullId } });
        }
      }
    }
    await tx.semenBull.update({ where: { id: bullId }, data: { dossierUpdatedAt: new Date() } });
    const [mediaCount, progenyCount, eventCount] = await Promise.all([
      tx.semenBullMedia.count({ where: { bullId } }),
      tx.semenBullProgeny.count({ where: { bullId } }),
      tx.semenBullEvent.count({ where: { bullId } }),
    ]);
    return { ok: true as const, value: { media: mediaCount, progeny: progenyCount, events: eventCount, removed } };
  });
}

/** Upload purposes a bull dossier accepts. Kept narrow so the size and MIME gates of the upload path stay exact. */
export const BULL_UPLOAD_PURPOSES = [
  MobileUploadPurpose.SEMEN_BULL_PHOTO,
  MobileUploadPurpose.SEMEN_BULL_VIDEO,
  MobileUploadPurpose.SEMEN_BULL_DOCUMENT,
] as const;

export type BullUploadPurpose = (typeof BULL_UPLOAD_PURPOSES)[number];

export interface BullUploadResult {
  fileId: string;
  purpose: BullUploadPurpose;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
}

/**
 * Takes one file for a bull dossier. The bytes decide the type (`ingestMobileUpload` sniffs them), the purpose
 * decides the size ceiling and the MIME allow-list, and the row is owned by the acting portal user so
 * `assertFilesAttachable` can verify it later.
 */
export async function uploadBullMedia(
  scope: SemenScope,
  form: FormData,
): Promise<SvcOk<BullUploadResult> | SemenFail> {
  const purposeRaw = form.get('purpose');
  const file = form.get('file');
  const purpose = BULL_UPLOAD_PURPOSES.find((p) => p === purposeRaw);
  if (!purpose) return fail(422, 'INVALID_PURPOSE', 'আপলোডের ধরন সঠিক নয়।');
  if (!(file instanceof File)) return fail(422, 'FILE_REQUIRED', 'ফাইল নির্বাচন করুন।');

  const result = await ingestMobileUpload({
    ownerUserId: scope.actorUserId,
    purpose,
    originalName: file.name || 'upload.bin',
    declaredMime: file.type || null,
    fileBuffer: Buffer.from(await file.arrayBuffer()),
  });

  if (result.ok === 'STORAGE_DISABLED') return fail(503, 'STORAGE_DISABLED', 'ফাইল সংরক্ষণ বন্ধ আছে।');
  if (result.ok === 'STORAGE_NOT_CONFIGURED') return fail(503, 'STORAGE_NOT_CONFIGURED', 'ফাইল সংরক্ষণ কনফিগার করা নেই।');
  if (result.ok === 'FILE_TOO_LARGE') return fail(413, 'FILE_TOO_LARGE', 'ফাইলের আকার সীমার বেশি।');
  if (result.ok === 'INVALID_TYPE') return fail(415, 'INVALID_TYPE', 'এই ধরনের ফাইল গ্রহণ করা হয় না।');
  if (result.ok === 'DANGEROUS_FILE') return fail(415, 'DANGEROUS_FILE', 'নিরাপত্তার কারণে ফাইলটি নেওয়া হয়নি।');

  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'bulls:upload',
    rowCount: 1,
  });
  return {
    ok: true,
    value: {
      fileId: result.id,
      purpose,
      mimeType: result.mimeType,
      sizeBytes: result.sizeBytes,
      width: result.width ?? null,
      height: result.height ?? null,
    },
  };
}

/** Cattle breeds for the picker. Read-only reference data, so no tenant filter applies to the list itself. */export async function listBullBreeds(
  scope: SemenScope,
): Promise<SvcOk<{ items: { id: string; slug: string; nameBn: string; nameEn: string }[] }> | SvcFail> {
  const rows = await getPrisma().livestockBreed.findMany({
    where: { isActive: true, animalType: 'CATTLE' },
    orderBy: { nameEn: 'asc' },
    select: { id: true, slug: true, nameBn: true, nameEn: true },
  });
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'bulls:breeds',
    rowCount: rows.length,
  });
  return { ok: true, value: { items: rows } };
}

/**
 * Resolves an upload for preview. The file must be attached to one of this organisation's bulls — a valid file id
 * from another company is a 404, exactly like a foreign bull id.
 */
export async function resolveBullMediaFile(
  scope: SemenScope,
  fileId: string,
): Promise<{ ok: true; storageKey: string; mimeType: string; originalName: string } | SemenFail> {
  const prisma = getPrisma();
  const ownedBull = { bull: { semenProviderId: scope.semenProviderId } } as const;
  const [attached, attachedToEvent] = await Promise.all([
    prisma.semenBullMedia.count({ where: { uploadedFileId: fileId, ...ownedBull } }),
    prisma.semenBullEvent.count({ where: { fileId, ...ownedBull } }),
  ]);
  if (attached + attachedToEvent === 0) {
    await recordPortalAccess({
      userId: scope.actorUserId,
      organizationId: scope.organizationId,
      kind: 'DENIED',
      dataset: 'semen:cross-tenant',
      filters: { table: 'uploadedFile', id: fileId },
    });
    return fail(404, 'NOT_FOUND', 'ফাইলটি খুঁজে পাওয়া যায়নি।');
  }
  const row = await prisma.uploadedFile.findFirst({
    where: { id: fileId, status: UploadedFileStatus.ACTIVE },
    select: { storageKey: true, mimeType: true, originalName: true },
  });
  if (!row) return fail(404, 'NOT_FOUND', 'ফাইলটি খুঁজে পাওয়া যায়নি।');
  return { ok: true, storageKey: row.storageKey, mimeType: row.mimeType, originalName: row.originalName };
}
