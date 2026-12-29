/**
 * The public half of a bull dossier.
 *
 * A published bull is not just a name and a breed: the website and the app show its photos, its proof of progeny and
 * its record book. Everything here is filtered on the media row's own moderation decision — a company may write the
 * caption and choose the order, but only a row the council marked APPROVED and the company marked public is ever
 * served to an anonymous visitor.
 */
import { getUploadedFileBytes } from '../../legacy/web/lib/storage/upload-download.js';
import { getPrisma } from '../../shared/database/prisma.js';

import { listPublicItems, type PublicLocale } from './public-showcase.repository.js';

export interface PublicBullMedia {
  fileId: string;
  kind: string;
  role: string;
  caption: string | null;
  widthPx: number | null;
  heightPx: number | null;
  mimeType: string | null;
  /** Path on this API, without a host. A client joins it onto the origin it already reads `/public/*` from. */
  path: string;
}

export interface PublicBullProgeny {
  sex: string;
  code: string | null;
  name: string | null;
  birthDate: string | null;
  damTag: string | null;
  upazila: string | null;
  district: string | null;
  dailyMilkLitres: number | null;
  lactationLitres: number | null;
  classification: string | null;
}

export interface PublicBullEvent {
  kind: string;
  occurredOn: string;
  title: string;
  detail: string | null;
  fileId: string | null;
}

export interface PublicBullDossier {
  /** Path of the card image, already resolved against the approved gallery. Null when the bull has no public photo. */
  coverPath: string | null;
  media: PublicBullMedia[];
  progeny: PublicBullProgeny[];
  events: PublicBullEvent[];
}

/**
 * Resolves a public listing id to the bull behind it, but only while the listing still passes the same gate
 * `/public/bulls/:id` uses. A bull that was un-published must stop serving its photos in the same instant its card
 * disappears, so the gate is asked here rather than re-implemented.
 */
export async function publishedBullId(listingId: string, locale: PublicLocale): Promise<string | null> {
  const { items } = await listPublicItems({ locale, types: ['bull'], id: listingId, page: 1, limit: 1 });
  if (!items[0]) return null;
  const listing = await getPrisma().publicBullListing.findUnique({
    where: { id: listingId },
    select: { semenBullId: true },
  });
  return listing?.semenBullId ?? null;
}

const mediaPath = (listingId: string, fileId: string): string =>
  `/public/bulls/${encodeURIComponent(listingId)}/media/${encodeURIComponent(fileId)}`;

/** The cover an admin pinned on the listing. It is advisory: the gallery filter decides whether it can be shown. */
async function heroFileId(listingId: string): Promise<string | null> {
  const listing = await getPrisma().publicBullListing.findUnique({
    where: { id: listingId },
    select: { heroFileId: true },
  });
  return listing?.heroFileId ?? null;
}

/** `null` means the listing is not public: the caller answers 404, not an empty dossier. */
export async function loadPublicBullDossier(
  listingId: string,
  locale: PublicLocale,
): Promise<PublicBullDossier | null> {
  const bullId = await publishedBullId(listingId, locale);
  if (!bullId) return null;
  const prisma = getPrisma();
  const bn = locale === 'bn';

  const [media, progeny, events] = await Promise.all([
    prisma.semenBullMedia.findMany({
      where: { bullId, moderationStatus: 'APPROVED', isPublic: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: {
        uploadedFileId: true,
        kind: true,
        role: true,
        captionBn: true,
        captionEn: true,
        widthPx: true,
        heightPx: true,
        mimeType: true,
      },
    }),
    prisma.semenBullProgeny.findMany({
      where: { bullId },
      orderBy: [{ sortOrder: 'asc' }, { birthDate: 'desc' }],
      select: {
        sex: true,
        code: true,
        name: true,
        birthDate: true,
        damTag: true,
        upazila: true,
        district: true,
        dailyMilkLitres: true,
        lactationLitres: true,
        classification: true,
      },
    }),
    prisma.semenBullEvent.findMany({
      where: { bullId },
      orderBy: { occurredOn: 'desc' },
      select: { kind: true, occurredOn: true, titleBn: true, titleEn: true, detailBn: true, detailEn: true, fileId: true },
    }),
  ]);

  const photos = media.filter((row) => row.kind === 'PHOTO');
  const hero = await heroFileId(listingId);
  const cover =
    (hero ? photos.find((row) => row.uploadedFileId === hero) : undefined) ??
    photos.find((row) => row.role === 'COVER') ??
    photos[0] ??
    null;

  return {
    coverPath: cover ? mediaPath(listingId, cover.uploadedFileId) : null,
    media: media.map((row) => ({
      fileId: row.uploadedFileId,
      kind: row.kind,
      role: row.role,
      caption: bn ? (row.captionBn ?? row.captionEn) : (row.captionEn ?? row.captionBn),
      widthPx: row.widthPx,
      heightPx: row.heightPx,
      mimeType: row.mimeType,
      path: mediaPath(listingId, row.uploadedFileId),
    })),
    progeny: progeny.map((row) => ({
      ...row,
      birthDate: row.birthDate ? row.birthDate.toISOString() : null,
    })),
    events: events.map((row) => ({
      kind: row.kind,
      occurredOn: row.occurredOn.toISOString(),
      title: (bn ? (row.titleBn ?? row.titleEn) : (row.titleEn ?? row.titleBn)) ?? '—',
      detail: bn ? (row.detailBn ?? row.detailEn) : (row.detailEn ?? row.detailBn),
      fileId: row.fileId,
    })),
  };
}

export interface PublicBullFile {
  body: Buffer;
  contentType: string;
}

/**
 * One published file, for the media route. The file id alone is not authority: it must be attached to a media row of
 * this bull, and that row must be approved and public.
 */
export async function readPublicBullMedia(
  listingId: string,
  fileId: string,
  locale: PublicLocale,
): Promise<PublicBullFile | 'NOT_FOUND' | 'NOT_CONFIGURED' | 'READ_FAILED'> {
  const bullId = await publishedBullId(listingId, locale);
  if (!bullId) return 'NOT_FOUND';
  const row = await getPrisma().semenBullMedia.findFirst({
    where: { bullId, uploadedFileId: fileId, moderationStatus: 'APPROVED', isPublic: true },
    select: { id: true },
  });
  if (!row) return 'NOT_FOUND';
  return getUploadedFileBytes(fileId);
}
