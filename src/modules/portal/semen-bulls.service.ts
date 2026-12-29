/**
 * Company portal — the bulls this company owns, read as a full dossier.
 *
 * Reads are provider-scoped. Writes are branchy by design: a bull that is still `DRAFT` or
 * `PENDING_VERIFICATION` may be corrected directly (nothing has been verified yet), while an approved bull can only
 * be changed through a `SemenChangeRequest` so the verified record and the company's claim stay distinguishable.
 *
 * The dossier is one read model: every scalar column on the bull, plus its media, progeny and timeline children.
 * The editor needs all of it at once, and three round trips from one page would only let them disagree.
 */
import type { SvcFail, SvcOk } from './organization.service.js';
import { recordPortalAccess } from './portal-audit.js';
import { bullProposalSchema, changeReasonSchema, submitChange, toBullPatch } from './semen-changes.service.js';
import {
  bullWhere,
  noteMissedLookup,
  ownBull,
  semenFail,
  semenNotFound,
  type SemenFail,
  type SemenScope,
} from './semen-scope.js';
import { SemenBullStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';

const fail = semenFail;

/** Statuses a company may still edit in place. Anything else needs a reviewed change request. */
export const EDITABLE_BULL_STATUSES: readonly SemenBullStatus[] = [
  SemenBullStatus.DRAFT,
  SemenBullStatus.PENDING_VERIFICATION,
];

/**
 * Every scalar column the editor shows. Left out on purpose: `ownBullId`, `grandsireId`, `breedMixJson`,
 * `provenanceJson` and `mediaRightsStatus` — legacy or internal columns no portal field writes, and selecting
 * them would only invite somebody to render a number nobody maintains.
 */
const bullScalarSelect = {
  id: true,
  code: true,
  name: true,
  nameBn: true,
  breedId: true,
  birthDate: true,
  nationalRegistrationNo: true,
  registrationBody: true,
  registrationDate: true,
  tagNo: true,
  colorMarkings: true,
  hornStatus: true,
  sireId: true,
  sireName: true,
  sireBreed: true,
  sireRegistrationNo: true,
  paternalGrandsireName: true,
  paternalGranddamName: true,
  damId: true,
  damName: true,
  damBreed: true,
  damRegistrationNo: true,
  damSireName: true,
  damLactationCount: true,
  maternalGranddamName: true,
  damDailyMilkLitres: true,
  damTotalMilkLitres: true,
  damFatPercent: true,
  damProteinPercent: true,
  birthWeightKg: true,
  currentWeightKg: true,
  heightAtWithersCm: true,
  bodyLengthCm: true,
  heartGirthCm: true,
  bodyConditionScore: true,
  conceptionRatePercent: true,
  easeOfCalvingScore: true,
  stillbirthRatePercent: true,
  repeatBreedingPercent: true,
  inbreedingCoeffPercent: true,
  geneticEvaluationJson: true,
  pedigreeJson: true,
  countryOfOrigin: true,
  studName: true,
  importerName: true,
  bloodline: true,
  semenType: true,
  taglineBn: true,
  taglineEn: true,
  summaryBn: true,
  summaryEn: true,
  descriptionBn: true,
  descriptionEn: true,
  certifyingBody: true,
  certificationDate: true,
  catalogOrigin: true,
  healthCertFileIds: true,
  needsHumanReview: true,
  status: true,
  verifiedAt: true,
  dossierUpdatedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

const mediaSelect = {
  id: true,
  kind: true,
  role: true,
  uploadedFileId: true,
  captionBn: true,
  captionEn: true,
  sortOrder: true,
  moderationStatus: true,
  isPublic: true,
  widthPx: true,
  heightPx: true,
  sizeBytes: true,
  mimeType: true,
  createdAt: true,
} as const;

const progenySelect = {
  id: true,
  sex: true,
  code: true,
  name: true,
  birthDate: true,
  damTag: true,
  ownerName: true,
  upazila: true,
  district: true,
  dailyMilkLitres: true,
  lactationLitres: true,
  classification: true,
  notes: true,
  sortOrder: true,
} as const;

const eventSelect = {
  id: true,
  kind: true,
  occurredOn: true,
  titleBn: true,
  titleEn: true,
  detailBn: true,
  detailEn: true,
  fileId: true,
} as const;

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** One section the editor can be missing. The key is stable so the client owns the wording of the fix. */
export interface DossierGap {
  key: string;
  labelBn: string;
  labelEn: string;
}

interface GapInput {
  code: string | null;
  name: string | null;
  nameBn: string | null;
  breedId: string | null;
  birthDate: Date | null;
  nationalRegistrationNo: string | null;
  sireName: string | null;
  damName: string | null;
  pedigreeJson: unknown;
  currentWeightKg: number | null;
  heightAtWithersCm: number | null;
  conceptionRatePercent: number | null;
  geneticEvaluationJson: unknown;
  summaryBn: string | null;
  summaryEn: string | null;
  photoCount: number;
  progenyCount: number;
  eventCount: number;
}

/**
 * What a dossier still lacks, and how complete it is. Nine checks, one per thing a breeding-bull page is actually
 * judged on — this is a publication readiness meter, not a field counter.
 */
export function evaluateDossier(b: GapInput): { percent: number; gaps: DossierGap[] } {
  const gaps: DossierGap[] = [];
  if (!b.breedId) gaps.push({ key: 'breed', labelBn: 'জাত', labelEn: 'Breed' });
  if (!b.birthDate) gaps.push({ key: 'birthDate', labelBn: 'জন্ম তারিখ', labelEn: 'Date of birth' });
  if (!b.name && !b.nameBn) gaps.push({ key: 'name', labelBn: 'নাম', labelEn: 'Name' });
  if (!b.nationalRegistrationNo) {
    gaps.push({ key: 'registration', labelBn: 'জাতীয় নিবন্ধন নম্বর', labelEn: 'National registration no.' });
  }
  if (!b.sireName && !b.damName && !b.pedigreeJson) {
    gaps.push({ key: 'pedigree', labelBn: 'বংশতালিকা', labelEn: 'Pedigree' });
  }
  if (b.currentWeightKg === null && b.heightAtWithersCm === null) {
    gaps.push({ key: 'conformation', labelBn: 'শরীরের মাপ', labelEn: 'Conformation' });
  }
  if (b.conceptionRatePercent === null && !b.geneticEvaluationJson) {
    gaps.push({ key: 'performance', labelBn: 'কর্মক্ষমতা / জিনগত মূল্যায়ন', labelEn: 'Performance / genetic evaluation' });
  }
  if (!b.summaryBn && !b.summaryEn) {
    gaps.push({ key: 'copy', labelBn: 'সংক্ষিপ্ত বিবরণ', labelEn: 'Consumer summary' });
  }
  if (b.photoCount === 0) gaps.push({ key: 'photo', labelBn: 'অন্তত একটি ছবি', labelEn: 'At least one photo' });
  if (b.progenyCount === 0) gaps.push({ key: 'progeny', labelBn: 'বংশধরের তালিকা', labelEn: 'Progeny list' });
  if (b.eventCount === 0) gaps.push({ key: 'history', labelBn: 'ইতিহাস / ক্যালভিং রেকর্ড', labelEn: 'History / calving record' });

  const total = 11;
  return { percent: Math.round(((total - gaps.length) / total) * 100), gaps };
}

/** The gaps that actually block "submit for verification" — an empty progeny list is normal for a young bull. */
const SUBMIT_BLOCKERS = new Set(['breed', 'birthDate', 'name', 'copy', 'photo']);

export interface BullListRow {
  bullId: string;
  code: string;
  name: string | null;
  nameBn: string | null;
  breedId: string | null;
  nationalRegistrationNo: string | null;
  sireId: string | null;
  status: SemenBullStatus;
  needsHumanReview: boolean;
  healthCertCount: number;
  mediaCount: number;
  photoCount: number;
  progenyCount: number;
  eventCount: number;
  coverFileId: string | null;
  completionPercent: number;
  batchCount: number;
  producedTotal: number;
  centralBalance: number;
  dossierUpdatedAt: string | null;
  updatedAt: string;
}

interface CoverCandidate {
  role: string;
  kind: string;
  uploadedFileId: string;
  isPublic: boolean;
  moderationStatus: string;
}

/**
 * The picture a card should show. A dedicated COVER wins; otherwise the first photo in order. An approved,
 * public row wins over a draft one, so the portal shows what the public sees whenever it can.
 */
function pickCover(media: readonly CoverCandidate[]): string | null {
  const photos = media.filter((m) => m.kind === 'PHOTO');
  if (photos.length === 0) return null;
  const rank = (m: CoverCandidate): number =>
    (m.role === 'COVER' ? 0 : 2) + (m.moderationStatus === 'APPROVED' && m.isPublic ? 0 : 1);
  return [...photos].sort((a, b) => rank(a) - rank(b))[0]?.uploadedFileId ?? null;
}

export async function listBulls(
  scope: SemenScope,
  filters: { status?: SemenBullStatus; search?: string; page?: number } = {},
): Promise<SvcOk<{ items: BullListRow[]; total: number; page: number; pageSize: number }> | SvcFail> {
  const prisma = getPrisma();
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = 50;
  const search = filters.search?.trim();
  const where = {
    ...bullWhere(scope),
    ...(filters.status ? { status: filters.status } : {}),
    ...(search
      ? {
          OR: [
            { code: { contains: search, mode: 'insensitive' as const } },
            { name: { contains: search, mode: 'insensitive' as const } },
            { nameBn: { contains: search, mode: 'insensitive' as const } },
            { nationalRegistrationNo: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {}),
  };
  const [rows, total, produced] = await Promise.all([
    prisma.semenBull.findMany({
      where,
      orderBy: [{ status: 'asc' }, { code: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        code: true,
        name: true,
        nameBn: true,
        breedId: true,
        birthDate: true,
        nationalRegistrationNo: true,
        sireId: true,
        sireName: true,
        damName: true,
        pedigreeJson: true,
        currentWeightKg: true,
        heightAtWithersCm: true,
        conceptionRatePercent: true,
        geneticEvaluationJson: true,
        summaryBn: true,
        summaryEn: true,
        status: true,
        needsHumanReview: true,
        healthCertFileIds: true,
        dossierUpdatedAt: true,
        updatedAt: true,
        _count: { select: { batches: true, media: true, progeny: true, events: true } },
        media: {
          orderBy: { sortOrder: 'asc' },
          select: { role: true, kind: true, uploadedFileId: true, isPublic: true, moderationStatus: true },
        },
        batches: {
          select: {
            id: true,
            bullId: true,
            companyBatchStocks: { where: { organizationId: scope.organizationId }, select: { balance: true } },
          },
        },
      },
    }),
    prisma.semenBull.count({ where }),
    // Production is a ledger fact (PRODUCED movements), never a denormalised counter that can drift.
    prisma.companyStockMovement.groupBy({
      by: ['batchId'],
      where: { organizationId: scope.organizationId, type: 'PRODUCED' },
      _sum: { quantityDelta: true },
    }),
  ]);
  const producedByBatch = new Map(produced.map((p) => [p.batchId, p._sum.quantityDelta ?? 0]));
  return {
    ok: true,
    value: {
      items: rows.map((b) => {
        const centralBalance = b.batches.reduce(
          (sum, batch) => sum + batch.companyBatchStocks.reduce((s, st) => s + st.balance, 0),
          0,
        );
        const producedTotal = b.batches.reduce((sum, batch) => sum + (producedByBatch.get(batch.id) ?? 0), 0);
        const photoCount = b.media.filter((m) => m.kind === 'PHOTO').length;
        const completion = evaluateDossier({
          ...b,
          photoCount,
          progenyCount: b._count.progeny,
          eventCount: b._count.events,
        });
        return {
          bullId: b.id,
          code: b.code,
          name: b.name,
          nameBn: b.nameBn,
          breedId: b.breedId,
          nationalRegistrationNo: b.nationalRegistrationNo,
          sireId: b.sireId,
          status: b.status,
          needsHumanReview: b.needsHumanReview,
          healthCertCount: b.healthCertFileIds.length,
          mediaCount: b._count.media,
          photoCount,
          progenyCount: b._count.progeny,
          eventCount: b._count.events,
          coverFileId: pickCover(b.media),
          completionPercent: completion.percent,
          batchCount: b._count.batches,
          producedTotal,
          centralBalance,
          dossierUpdatedAt: iso(b.dossierUpdatedAt),
          updatedAt: b.updatedAt.toISOString(),
        };
      }),
      total,
      page,
      pageSize,
    },
  };
}

export interface BullMediaRow {
  id: string;
  kind: string;
  role: string;
  uploadedFileId: string;
  captionBn: string | null;
  captionEn: string | null;
  sortOrder: number;
  moderationStatus: string;
  isPublic: boolean;
  widthPx: number | null;
  heightPx: number | null;
  sizeBytes: number | null;
  mimeType: string | null;
  createdAt: string;
}

export interface BullDossier {
  bullId: string;
  code: string;
  name: string | null;
  nameBn: string | null;
  breedId: string | null;
  breedNameBn: string | null;
  breedNameEn: string | null;
  birthDate: string | null;
  tagNo: string | null;
  colorMarkings: string | null;
  hornStatus: string | null;
  nationalRegistrationNo: string | null;
  registrationBody: string | null;
  registrationDate: string | null;
  pedigree: unknown;
  sireId: string | null;
  sireName: string | null;
  sireBreed: string | null;
  sireRegistrationNo: string | null;
  paternalGrandsireName: string | null;
  paternalGranddamName: string | null;
  damId: string | null;
  damName: string | null;
  damBreed: string | null;
  damRegistrationNo: string | null;
  damSireName: string | null;
  damLactationCount: number | null;
  maternalGranddamName: string | null;
  damDailyMilkLitres: number | null;
  damTotalMilkLitres: number | null;
  damFatPercent: number | null;
  damProteinPercent: number | null;
  birthWeightKg: number | null;
  currentWeightKg: number | null;
  heightAtWithersCm: number | null;
  bodyLengthCm: number | null;
  heartGirthCm: number | null;
  bodyConditionScore: number | null;
  conceptionRatePercent: number | null;
  easeOfCalvingScore: number | null;
  stillbirthRatePercent: number | null;
  repeatBreedingPercent: number | null;
  inbreedingCoeffPercent: number | null;
  geneticEvaluation: unknown;
  countryOfOrigin: string | null;
  studName: string | null;
  importerName: string | null;
  bloodline: string | null;
  semenType: string | null;
  taglineBn: string | null;
  taglineEn: string | null;
  summaryBn: string | null;
  summaryEn: string | null;
  descriptionBn: string | null;
  descriptionEn: string | null;
  certifyingBody: string | null;
  certificationDate: string | null;
  status: SemenBullStatus;
  needsHumanReview: boolean;
  verifiedAt: string | null;
  healthCertFileIds: string[];
  dossierUpdatedAt: string | null;
  updatedAt: string;
  createdAt: string;
}

export interface BullDetail {
  bull: BullDossier & {
    batchCount: number;
    producedTotal: number;
    centralBalance: number;
    mediaCount: number;
    progenyCount: number;
    eventCount: number;
    coverFileId: string | null;
    completionPercent: number;
    gaps: DossierGap[];
    editable: boolean;
  };
  media: BullMediaRow[];
  progeny: {
    id: string;
    sex: string;
    code: string | null;
    name: string | null;
    birthDate: string | null;
    damTag: string | null;
    ownerName: string | null;
    upazila: string | null;
    district: string | null;
    dailyMilkLitres: number | null;
    lactationLitres: number | null;
    classification: string | null;
    notes: string | null;
    sortOrder: number;
  }[];
  events: {
    id: string;
    kind: string;
    occurredOn: string;
    titleBn: string;
    titleEn: string | null;
    detailBn: string | null;
    detailEn: string | null;
    fileId: string | null;
  }[];
  batches: {
    batchId: string;
    batchNo: string;
    producedOn: string | null;
    expiresOn: string | null;
    strawsTotal: number | null;
    balance: number;
    status: string;
  }[];
  publication: { isApproved: boolean; publishedAt: string | null; heroFileId: string | null } | null;
  pendingChangeId: string | null;
}

export async function getBull(
  scope: SemenScope,
  bullId: string,
  request?: Request,
): Promise<SvcOk<BullDetail> | SemenFail> {
  return readBullDetail({ bullId, scope, ...(request ? { request } : {}) });
}

/** What the platform admin's editor shows: the same document, plus the provider the bull belongs to. */
export type AdminBullDetail = BullDetail & {
  provider: { id: string; name: string; nameBn: string | null };
};

/**
 * The same document, read without a company scope.
 *
 * Two things change and nothing else: the bull is not filtered by provider (the admin may open any bull), and the
 * stock block counts the whole provider instead of one company's ledger — `null` here means "every company on this
 * provider", the same arithmetic `stockIndex` uses for the register row, so the editor and the register cannot
 * disagree about a bull. `editable` is unconditionally true because an admin writes in place; there is no reviewer
 * above this actor to raise a change request to.
 */
export async function getBullForAdmin(bullId: string): Promise<SvcOk<AdminBullDetail> | SemenFail> {
  const read = await readBullDetail({ bullId, scope: null });
  if (!read.ok) return read;
  const row = await getPrisma().semenBull.findUnique({
    where: { id: bullId },
    select: { semenProvider: { select: { id: true, name: true, nameBn: true } } },
  });
  if (!row) return semenNotFound('ষাঁড়');
  return { ok: true, value: { ...read.value, provider: row.semenProvider } };
}

async function readBullDetail({
  bullId,
  scope,
  request,
}: {
  bullId: string;
  scope: SemenScope | null;
  request?: Request;
}): Promise<SvcOk<BullDetail> | SemenFail> {
  const prisma = getPrisma();
  const organizationId = scope?.organizationId ?? null;
  const bull = await prisma.semenBull.findFirst({
    where: scope ? { id: bullId, ...bullWhere(scope) } : { id: bullId },
    select: {
      ...bullScalarSelect,
      media: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: mediaSelect },
      progeny: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: progenySelect },
      events: { orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }], select: eventSelect },
      publicListing: { select: { isApproved: true, publishedAt: true, heroFileId: true } },
      batches: {
        orderBy: { batchNo: 'asc' },
        select: {
          id: true,
          batchNo: true,
          producedOn: true,
          expiresOn: true,
          strawsTotal: true,
          status: true,
          companyBatchStocks: organizationId
            ? { where: { organizationId }, select: { balance: true } }
            : { select: { balance: true } },
        },
      },
    },
  });
  if (!bull) {
    if (scope) await noteMissedLookup(scope, 'semenBull', bullId);
    return semenNotFound('ষাঁড়');
  }
  const [pending, produced, breed] = await Promise.all([
    prisma.semenChangeRequest.findFirst({
      where: {
        ...(organizationId ? { organizationId } : {}),
        targetType: 'BULL',
        targetId: bullId,
        status: 'PENDING',
      },
      select: { id: true },
    }),
    prisma.companyStockMovement.groupBy({
      by: ['batchId'],
      where: {
        ...(organizationId ? { organizationId } : {}),
        type: 'PRODUCED',
        batchId: { in: bull.batches.map((b) => b.id) },
      },
      _sum: { quantityDelta: true },
    }),
    bull.breedId
      ? prisma.livestockBreed.findUnique({
          where: { id: bull.breedId },
          select: { nameBn: true, nameEn: true },
        })
      : Promise.resolve(null),
  ]);
  const producedByBatch = new Map(produced.map((p) => [p.batchId, p._sum.quantityDelta ?? 0]));
  if (scope) {
    await recordPortalAccess({
      userId: scope.actorUserId,
      organizationId: scope.organizationId,
      kind: 'VIEW',
      dataset: 'bulls',
      rowCount: 1,
      ...(request ? { request } : {}),
    });
  }
  const centralBalance = bull.batches.reduce(
    (sum, b) => sum + b.companyBatchStocks.reduce((s, st) => s + st.balance, 0),
    0,
  );
  const photoCount = bull.media.filter((m) => m.kind === 'PHOTO').length;
  const completion = evaluateDossier({
    ...bull,
    photoCount,
    progenyCount: bull.progeny.length,
    eventCount: bull.events.length,
  });
  return {
    ok: true,
    value: {
      bull: {
        bullId: bull.id,
        code: bull.code,
        name: bull.name,
        nameBn: bull.nameBn,
        breedId: bull.breedId,
        breedNameBn: breed?.nameBn ?? null,
        breedNameEn: breed?.nameEn ?? null,
        birthDate: iso(bull.birthDate),
        tagNo: bull.tagNo,
        colorMarkings: bull.colorMarkings,
        hornStatus: bull.hornStatus,
        nationalRegistrationNo: bull.nationalRegistrationNo,
        registrationBody: bull.registrationBody,
        registrationDate: iso(bull.registrationDate),
        pedigree: bull.pedigreeJson,
        sireId: bull.sireId,
        sireName: bull.sireName,
        sireBreed: bull.sireBreed,
        sireRegistrationNo: bull.sireRegistrationNo,
        paternalGrandsireName: bull.paternalGrandsireName,
        paternalGranddamName: bull.paternalGranddamName,
        damId: bull.damId,
        damName: bull.damName,
        damBreed: bull.damBreed,
        damRegistrationNo: bull.damRegistrationNo,
        damSireName: bull.damSireName,
        damLactationCount: bull.damLactationCount,
        maternalGranddamName: bull.maternalGranddamName,
        damDailyMilkLitres: bull.damDailyMilkLitres,
        damTotalMilkLitres: bull.damTotalMilkLitres,
        damFatPercent: bull.damFatPercent,
        damProteinPercent: bull.damProteinPercent,
        birthWeightKg: bull.birthWeightKg,
        currentWeightKg: bull.currentWeightKg,
        heightAtWithersCm: bull.heightAtWithersCm,
        bodyLengthCm: bull.bodyLengthCm,
        heartGirthCm: bull.heartGirthCm,
        bodyConditionScore: bull.bodyConditionScore,
        conceptionRatePercent: bull.conceptionRatePercent,
        easeOfCalvingScore: bull.easeOfCalvingScore,
        stillbirthRatePercent: bull.stillbirthRatePercent,
        repeatBreedingPercent: bull.repeatBreedingPercent,
        inbreedingCoeffPercent: bull.inbreedingCoeffPercent,
        geneticEvaluation: bull.geneticEvaluationJson,
        countryOfOrigin: bull.countryOfOrigin,
        studName: bull.studName,
        importerName: bull.importerName,
        bloodline: bull.bloodline,
        semenType: bull.semenType,
        taglineBn: bull.taglineBn,
        taglineEn: bull.taglineEn,
        summaryBn: bull.summaryBn,
        summaryEn: bull.summaryEn,
        descriptionBn: bull.descriptionBn,
        descriptionEn: bull.descriptionEn,
        certifyingBody: bull.certifyingBody,
        certificationDate: iso(bull.certificationDate),
        status: bull.status,
        needsHumanReview: bull.needsHumanReview,
        verifiedAt: iso(bull.verifiedAt),
        healthCertFileIds: bull.healthCertFileIds,
        dossierUpdatedAt: iso(bull.dossierUpdatedAt),
        updatedAt: bull.updatedAt.toISOString(),
        createdAt: bull.createdAt.toISOString(),
        batchCount: bull.batches.length,
        producedTotal: bull.batches.reduce((sum, b) => sum + (producedByBatch.get(b.id) ?? 0), 0),
        centralBalance,
        mediaCount: bull.media.length,
        progenyCount: bull.progeny.length,
        eventCount: bull.events.length,
        coverFileId: pickCover(bull.media),
        completionPercent: completion.percent,
        gaps: completion.gaps,
        editable: scope ? EDITABLE_BULL_STATUSES.includes(bull.status) : true,
      },
      media: bull.media.map((m) => ({
        id: m.id,
        kind: m.kind,
        role: m.role,
        uploadedFileId: m.uploadedFileId,
        captionBn: m.captionBn,
        captionEn: m.captionEn,
        sortOrder: m.sortOrder,
        moderationStatus: m.moderationStatus,
        isPublic: m.isPublic,
        widthPx: m.widthPx,
        heightPx: m.heightPx,
        sizeBytes: m.sizeBytes,
        mimeType: m.mimeType,
        createdAt: m.createdAt.toISOString(),
      })),
      progeny: bull.progeny.map((p) => ({
        id: p.id,
        sex: p.sex,
        code: p.code,
        name: p.name,
        birthDate: iso(p.birthDate),
        damTag: p.damTag,
        ownerName: p.ownerName,
        upazila: p.upazila,
        district: p.district,
        dailyMilkLitres: p.dailyMilkLitres,
        lactationLitres: p.lactationLitres,
        classification: p.classification,
        notes: p.notes,
        sortOrder: p.sortOrder,
      })),
      events: bull.events.map((e) => ({
        id: e.id,
        kind: e.kind,
        occurredOn: e.occurredOn.toISOString(),
        titleBn: e.titleBn,
        titleEn: e.titleEn,
        detailBn: e.detailBn,
        detailEn: e.detailEn,
        fileId: e.fileId,
      })),
      batches: bull.batches.map((b) => ({
        batchId: b.id,
        batchNo: b.batchNo,
        producedOn: iso(b.producedOn),
        expiresOn: iso(b.expiresOn),
        strawsTotal: b.strawsTotal,
        balance: b.companyBatchStocks.reduce((s, st) => s + st.balance, 0),
        status: b.status,
      })),
      publication: bull.publicListing
        ? {
            isApproved: bull.publicListing.isApproved,
            publishedAt: iso(bull.publicListing.publishedAt),
            heroFileId: bull.publicListing.heroFileId,
          }
        : null,
      pendingChangeId: pending?.id ?? null,
    },
  };
}

/**
 * Corrects a bull the council has not verified yet. Approved bulls are refused here on purpose: their history is
 * part of what the council verified, so a change must be reviewed.
 */
export async function correctPendingBull(
  scope: SemenScope,
  bullId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ bullId: string }> | SvcFail> {
  const parsed = bullProposalSchema.safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ষাঁড়ের তথ্য সঠিক নয়।');
  const bull = await ownBull(scope, bullId);
  if (!bull) return semenNotFound('ষাঁড়');
  if (!EDITABLE_BULL_STATUSES.includes(bull.status as SemenBullStatus)) {
    return fail(409, 'REVIEW_REQUIRED', 'অনুমোদিত ষাঁড়ের তথ্য পরিবর্তনের জন্য অনুমোদন লাগবে।');
  }
  const patch = toBullPatch(parsed.data);
  if (Object.keys(patch).length === 0) return fail(422, 'NOTHING_TO_CHANGE', 'পরিবর্তন করার কিছু নেই।');
  await getPrisma().semenBull.update({
    where: { id: bullId },
    data: { ...patch, dossierUpdatedAt: new Date() },
  });
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'bulls',
    rowCount: 1,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { bullId } };
}

/** Proposes a change to an already-approved bull. The row is not touched until an admin approves. */
export async function proposeBullUpdate(
  scope: SemenScope,
  bullId: string,
  input: unknown,
  request?: Request,
): Promise<SvcOk<{ changeId: string }> | SvcFail> {
  const parsed = bullProposalSchema.extend({ reason: changeReasonSchema }).safeParse(input);
  if (!parsed.success) return fail(422, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'ষাঁড়ের তথ্য সঠিক নয়।');
  const { reason, ...proposed } = parsed.data;
  const patch = toBullPatch(proposed);
  const prisma = getPrisma();
  const before = await prisma.semenBull.findFirst({
    where: { id: bullId, ...bullWhere(scope) },
    select: bullScalarSelect,
  });
  if (!before) return semenNotFound('ষাঁড়');
  // A patch that only touches certificate attachments is reviewed as a certificate change, not a data change.
  const reviewKind = Object.keys(patch).every((k) => k === 'healthCertFileIds') ? 'CERTIFICATE' : 'UPDATE';
  return submitChange(
    scope,
    {
      targetType: 'BULL',
      targetId: bullId,
      reviewKind,
      proposed: { ...patch },
      before: { ...before },
      reason,
    },
    request,
  );
}

/**
 * DRAFT → PENDING_VERIFICATION.
 *
 * A dossier is assembled over days, so the transition is explicit and gated: a bull with no breed, no birth date,
 * no photo and no consumer copy would enter the council's queue as an empty row and be rejected for a reason the
 * company already knew. The gate names the gaps instead.
 */
export async function submitBullForVerification(
  scope: SemenScope,
  bullId: string,
  request?: Request,
): Promise<SvcOk<{ bullId: string; status: SemenBullStatus }> | SvcFail> {
  const prisma = getPrisma();
  const bull = await prisma.semenBull.findFirst({
    where: { id: bullId, ...bullWhere(scope) },
    select: {
      id: true,
      code: true,
      name: true,
      nameBn: true,
      breedId: true,
      birthDate: true,
      nationalRegistrationNo: true,
      sireName: true,
      damName: true,
      pedigreeJson: true,
      currentWeightKg: true,
      heightAtWithersCm: true,
      conceptionRatePercent: true,
      geneticEvaluationJson: true,
      summaryBn: true,
      summaryEn: true,
      status: true,
      _count: { select: { progeny: true, events: true, media: true } },
      media: { select: { kind: true } },
    },
  });
  if (!bull) {
    await noteMissedLookup(scope, 'semenBull', bullId);
    return semenNotFound('ষাঁড়');
  }
  if (bull.status === SemenBullStatus.PENDING_VERIFICATION) {
    return { ok: true, value: { bullId, status: bull.status } };
  }
  if (bull.status !== SemenBullStatus.DRAFT && bull.status !== SemenBullStatus.REJECTED) {
    return fail(409, 'NOT_SUBMITTABLE', 'এই ষাঁড়টি আর জমা দেওয়ার অবস্থায় নেই।');
  }
  const { gaps } = evaluateDossier({
    ...bull,
    photoCount: bull.media.filter((m) => m.kind === 'PHOTO').length,
    progenyCount: bull._count.progeny,
    eventCount: bull._count.events,
  });
  const blocking = gaps.filter((g) => SUBMIT_BLOCKERS.has(g.key));
  if (blocking.length > 0) {
    return {
      ok: false,
      status: 422,
      code: 'DOSSIER_INCOMPLETE',
      message: `যাচাইয়ের জন্য জমা দিতে বাকি আছে: ${blocking.map((g) => g.labelBn).join(', ')}।`,
    };
  }
  await prisma.semenBull.update({
    where: { id: bullId },
    data: { status: SemenBullStatus.PENDING_VERIFICATION, dossierUpdatedAt: new Date() },
  });
  await recordPortalAccess({
    userId: scope.actorUserId,
    organizationId: scope.organizationId,
    kind: 'VIEW',
    dataset: 'bulls:submit',
    rowCount: 1,
    ...(request ? { request } : {}),
  });
  return { ok: true, value: { bullId, status: SemenBullStatus.PENDING_VERIFICATION } };
}
