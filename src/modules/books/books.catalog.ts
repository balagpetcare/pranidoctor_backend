/**
 * Customer side of বইঘর: browsing, details, contents, reviews, the free claim, the licence, the sample
 * and the encrypted package. Guest may browse and read samples; everything personal needs the token.
 * The server decides price, entitlement and state; the app is never trusted for any of them.
 */
import type { Request } from 'express';

import { toBengaliDigits } from './books.bijoy.js';
import { unwrapContentKey, decryptChunk, type PackageHeader, type PackageManifest } from './books.crypto.js';
import { readBookSettings } from './books.settings.js';
import { BooksError, numberOrNull, prisma, queryNumber, queryString, rateLimit } from './books.shared.js';
import { getStorage } from '../media/storage/index.js';
import { isMultipartCapable } from '../media/storage/interfaces/multipart-storage.interface.js';

export const VISIBLE_STATUSES = ['PUBLISHED'] as const;

interface BookRow {
  id: string;
  slug: string;
  titleBn: string;
  titleEn: string | null;
  subtitle: string | null;
  description: string | null;
  language: string;
  status: string;
  access: string;
  priceBdt: unknown;
  coverUrl: string | null;
  pageCount: number | null;
  currentFileId: string | null;
  isNew: boolean;
  isPinned: boolean;
  sortOrder: number;
  readCount: number;
  downloadAllowed: boolean;
  publishedAt: Date | null;
  authors: Array<{ author: { id: string; nameBn: string; nameEn: string | null; title: string | null; degree: string | null; photoUrl: string | null; doctorId: string | null } }>;
  subjects: Array<{ subject: { id: string; slug: string; nameBn: string; nameEn: string | null; kind: string; pictureUrl: string | null } }>;
}

const AUTHORS_SELECT = {
  orderBy: { sortOrder: 'asc' as const },
  select: {
    author: { select: { id: true, nameBn: true, nameEn: true, title: true, degree: true, photoUrl: true, bio: true, doctorId: true } },
  },
};

const SUBJECTS_SELECT = {
  orderBy: { sortOrder: 'asc' as const },
  select: { subject: { select: { id: true, slug: true, nameBn: true, nameEn: true, kind: true, pictureUrl: true } } },
};

const BOOK_SELECT = {
  id: true,
  slug: true,
  titleBn: true,
  titleEn: true,
  subtitle: true,
  description: true,
  language: true,
  status: true,
  access: true,
  priceBdt: true,
  coverUrl: true,
  pageCount: true,
  currentFileId: true,
  isNew: true,
  isPinned: true,
  sortOrder: true,
  readCount: true,
  downloadAllowed: true,
  publishedAt: true,
  authors: AUTHORS_SELECT,
  subjects: SUBJECTS_SELECT,
} as const;

export function bookCard(book: BookRow) {
  const price = numberOrNull(book.priceBdt);
  return {
    id: book.id,
    slug: book.slug,
    title: book.titleBn,
    titleEn: book.titleEn,
    subtitle: book.subtitle,
    coverUrl: book.coverUrl,
    access: book.access,
    priceBdt: price,
    isNew: book.isNew,
    pageCount: book.pageCount,
    downloadAllowed: book.downloadAllowed,
    authors: book.authors.map((a) => ({
      id: a.author.id,
      name: a.author.nameBn,
      nameEn: a.author.nameEn,
      title: a.author.title,
      degree: a.author.degree,
      photoUrl: authorPhotoUrl(a.author.id, a.author.photoUrl),
    })),
    subjects: book.subjects.map((s) => ({ id: s.subject.id, slug: s.subject.slug, name: s.subject.nameBn, kind: s.subject.kind })),
  };
}

export async function bookDetail(book: BookRow, userId: string | null) {
  const [rating, entitlement, favorite, progress, file] = await Promise.all([
    prisma().bookReview.aggregate({ where: { bookId: book.id, hidden: false }, _avg: { stars: true }, _count: true }),
    userId ? prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId, bookId: book.id } } }) : null,
    userId ? prisma().bookFavorite.findUnique({ where: { userId_bookId: { userId, bookId: book.id } } }) : null,
    userId ? prisma().bookProgress.findFirst({ where: { userId, bookId: book.id, deleted: false }, orderBy: { clientUpdatedAt: 'desc' } }) : null,
    book.currentFileId
      ? prisma().bookFile.findUnique({ where: { id: book.currentFileId }, select: { sizeBytes: true, pageCount: true, textStatus: true, version: true } })
      : null,
  ]);
  const sizeMb = file ? Math.round((Number(file.sizeBytes) / (1024 * 1024)) * 10) / 10 : null;
  return {
    ...bookCard(book),
    description: book.description,
    language: book.language,
    publishedAt: book.publishedAt,
    rating: rating._count ? { average: Math.round((rating._avg.stars ?? 0) * 10) / 10, count: rating._count } : null,
    sizeMb,
    hasText: file?.textStatus === 'APPROVED',
    owned: Boolean(entitlement?.active),
    favorite: Boolean(favorite),
    progress: progress ? { pdfPage: progress.pdfPage, printedPage: progress.printedPage, percent: numberOrNull(progress.percent) } : null,
    authorFollowed: userId
      ? (
          await prisma().bookAuthorFollow.findFirst({
            where: { userId, authorId: { in: book.authors.map((a) => a.author.id) } },
            select: { authorId: true },
          })
        )?.authorId ?? null
      : null,
    doctorAvailable: book.authors.some((a) => a.author.doctorId),
  };
}

export interface ListQuery {
  subject?: string;
  access?: 'FREE' | 'PAID';
  sort?: 'new' | 'read' | 'price' | 'name';
  q?: string;
  cursor?: string;
  limit?: number;
}

export function listQueryOf(req: Request): ListQuery {
  const access = queryString(req, 'access')?.toUpperCase();
  const sort = queryString(req, 'sort');
  const subject = queryString(req, 'subject');
  const q = queryString(req, 'q')?.slice(0, 80);
  const cursor = queryString(req, 'cursor');
  return {
    ...(subject ? { subject } : {}),
    ...(access === 'FREE' || access === 'PAID' ? { access } : {}),
    sort: sort === 'read' || sort === 'price' || sort === 'name' ? sort : 'new',
    ...(q ? { q } : {}),
    ...(cursor ? { cursor } : {}),
    limit: Math.min(50, Math.max(1, queryNumber(req, 'limit') ?? 20)),
  };
}

/** Keyset paging on (sortOrder, id) or (publishedAt, id); a cursor is an opaque `value|id`. */
export async function listBooks(query: ListQuery, onlyIds?: string[]) {
  const where: Record<string, unknown> = { status: 'PUBLISHED' };
  if (query.access) where['access'] = query.access;
  if (onlyIds) where['id'] = { in: onlyIds };
  if (query.subject) where['subjects'] = { some: { subject: { slug: query.subject } } };
  if (query.q) {
    where['OR'] = [
      { titleBn: { contains: query.q, mode: 'insensitive' } },
      { titleEn: { contains: query.q, mode: 'insensitive' } },
      { subtitle: { contains: query.q, mode: 'insensitive' } },
      { authors: { some: { author: { nameBn: { contains: query.q, mode: 'insensitive' } } } } },
    ];
  }
  const orderBy =
    query.sort === 'read'
      ? [{ readCount: 'desc' as const }, { id: 'asc' as const }]
      : query.sort === 'price'
        ? [{ priceBdt: 'asc' as const }, { id: 'asc' as const }]
        : query.sort === 'name'
          ? [{ titleBn: 'asc' as const }]
          : [{ isPinned: 'desc' as const }, { sortOrder: 'asc' as const }, { publishedAt: 'desc' as const }, { id: 'asc' as const }];

  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  const limit = query.limit ?? 20;
  const rows = await prisma().book.findMany({
    where,
    orderBy,
    take: limit + 1,
    ...(cursor ? { skip: 1, cursor: { id: cursor.id } } : {}),
    select: BOOK_SELECT,
  });
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  return { items: page.map((b) => bookCard(b as BookRow)), next: hasMore ? encodeCursor(page[page.length - 1]!.id) : null };
}

/** P15: one card mapper for every shelf. `/home` pinned and the author page both go through `bookCard`,
 * so a shelf never returns `titleBn` where the app reads `title`. */
export async function pinnedBooks() {
  const rows = await prisma().book.findMany({
    where: { status: 'PUBLISHED', isPinned: true },
    orderBy: [{ sortOrder: 'asc' }],
    take: 6,
    select: BOOK_SELECT,
  });
  return rows.map((b) => bookCard(b as BookRow));
}

/** P15: the books on an author page, through the same card mapper as every other list. */
export async function cardsByAuthor(authorId: string) {
  const links = await prisma().bookAuthorLink.findMany({
    where: { authorId, book: { status: 'PUBLISHED' } },
    orderBy: { sortOrder: 'asc' },
    select: { book: { select: BOOK_SELECT } },
  });
  return links.map((l) => bookCard(l.book as BookRow));
}

const encodeCursor = (id: string): string => Buffer.from(`v1|${id}`, 'utf8').toString('base64url');
const decodeCursor = (raw: string): { id: string } | null => {
  try {
    const [v, id] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
    return v === 'v1' && id ? { id } : null;
  } catch {
    return null;
  }
};

export async function bookById(idOrSlug: string) {
  const book = await prisma().book.findFirst({
    where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    select: BOOK_SELECT,
  });
  if (!book) throw new BooksError(404, 'BOOK_NOT_FOUND', 'বইটি পাওয়া যায়নি।');
  return book as BookRow;
}

export async function subjectsWithCounts() {
  const rows = await prisma().bookSubject.findMany({
    where: { active: true },
    orderBy: { sortOrder: 'asc' },
    select: {
      id: true,
      slug: true,
      kind: true,
      nameBn: true,
      nameEn: true,
      pictureUrl: true,
      books: { select: { bookId: true } },
    },
  });
  const publishedLinks = await prisma().bookSubjectLink.findMany({
    where: { book: { status: 'PUBLISHED' } },
    select: { subjectId: true },
  });
  const bySubject = new Map<string, number>();
  for (const l of publishedLinks) bySubject.set(l.subjectId, (bySubject.get(l.subjectId) ?? 0) + 1);
  return rows.map((s) => ({
    id: s.id,
    slug: s.slug,
    kind: s.kind,
    name: s.nameBn,
    nameEn: s.nameEn,
    pictureUrl: s.pictureUrl,
    bookCount: bySubject.get(s.id) ?? 0,
  }));
}

/** Search books, authors and inside approved text. Bengali-safe grams are not needed for titles. */
export async function searchBooks(q: string, limit = 20) {
  if (!q.trim()) return { books: [], authors: [], inside: [] };
  const [books, authors, inside] = await Promise.all([
    prisma().book.findMany({
      where: {
        status: 'PUBLISHED',
        OR: [
          { titleBn: { contains: q, mode: 'insensitive' } },
          { titleEn: { contains: q, mode: 'insensitive' } },
          { subtitle: { contains: q, mode: 'insensitive' } },
        ],
      },
      take: limit,
      select: BOOK_SELECT,
    }),
    prisma().bookAuthor.findMany({
      where: { OR: [{ nameBn: { contains: q, mode: 'insensitive' } }, { nameEn: { contains: q, mode: 'insensitive' } }] },
      take: 10,
      select: { id: true, nameBn: true, nameEn: true, title: true, photoUrl: true },
    }),
    prisma().bookPageText.findMany({
      where: { text: { contains: q, mode: 'insensitive' }, file: { textStatus: 'APPROVED', book: { status: 'PUBLISHED' } } },
      take: limit,
      select: { pdfPage: true, text: true, file: { select: { bookId: true, book: { select: { id: true, titleBn: true } } } } },
    }),
  ]);
  return {
    books: books.map((b) => bookCard(b as BookRow)),
    authors: authors.map((a) => ({ id: a.id, name: a.nameBn, nameEn: a.nameEn, title: a.title, photoUrl: authorPhotoUrl(a.id, a.photoUrl) })),
    inside: inside.map((row) => ({
      bookId: row.file.bookId,
      title: row.file.book.titleBn,
      pdfPage: row.pdfPage,
      snippet: row.text.slice(0, 160),
    })),
  };
}

export async function bookToc(bookId: string, userId: string | null) {
  const book = await bookById(bookId);
  if (!book.currentFileId) return { bookId: book.id, entries: [], hasEmergency: false };
  const rows = await prisma().bookTocEntry.findMany({
    where: { fileId: book.currentFileId },
    orderBy: { sortOrder: 'asc' },
    select: { id: true, parentId: true, chapterLabel: true, title: true, printedPage: true, pdfPage: true, isSample: true, isEmergency: true, sortOrder: true },
  });
  const owned = userId
    ? Boolean((await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId, bookId: book.id } }, select: { active: true } }))?.active)
    : false;
  const freeUnlocked = book.access === 'FREE' && Boolean(owned);
  return {
    bookId: book.id,
    owned,
    hasEmergency: rows.some((r) => r.isEmergency),
    entries: rows.map((r) => ({
      ...r,
      printedPageBn: r.printedPage === null ? null : toBengaliDigits(r.printedPage),
      openable: r.pdfPage !== null && (owned || r.isSample),
      locked: !owned && !r.isSample && !freeUnlocked,
    })),
  };
}

// ---------------------------------------------------------------------------
// Entitlement, licence, devices
// ---------------------------------------------------------------------------

export async function claimFreeBook(bookId: string, userId: string) {
  const book = await bookById(bookId);
  if (book.status !== 'PUBLISHED') throw new BooksError(404, 'BOOK_NOT_FOUND', 'বইটি পাওয়া যায়নি।');
  if (book.access !== 'FREE') throw new BooksError(409, 'BOOK_NOT_FREE', 'এই বইটি কিনতে হবে।');
  const existing = await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId, bookId: book.id } } });
  if (existing) return { entitlement: existing, created: false };
  const entitlement = await prisma().bookEntitlement.create({
    data: { userId, bookId: book.id, source: 'FREE' },
  });
  return { entitlement, created: true };
}

/** One entitlement per user and book; a second claim never creates a second row. */
export async function grantEntitlement(input: {
  userId: string;
  bookId: string;
  source: 'FREE' | 'PURCHASE' | 'GIFT';
  priceBdt?: number | null;
  orderId?: string | null;
}) {
  return prisma().bookEntitlement.upsert({
    where: { userId_bookId: { userId: input.userId, bookId: input.bookId } },
    create: {
      userId: input.userId,
      bookId: input.bookId,
      source: input.source,
      priceBdt: input.priceBdt ?? null,
      orderId: input.orderId ?? null,
    },
    update: { active: true, revokedReason: null, revokedAt: null, source: input.source },
  });
}

export interface Licence {
  bookId: string;
  fileId: string;
  version: number;
  contentKey: string;
  manifest: { pdf: PackageManifest | null; text: PackageManifest | null };
  packagePath: string;
  textPackagePath: string | null;
  packageSize: number | null;
  downloadAllowed: boolean;
  screenshotBlock: boolean;
  buyerMark: boolean;
  /** Q11: the text printed on each page when buyer mark is on — a masked phone or a short account code. */
  buyerMarkText: string | null;
  doctorButton: boolean;
}

/**
 * What the reader needs to open a book: the entitlement, the book state, the device limit, then the
 * content key and manifest. `no-store`, rate limited, and never logged.
 */
export async function issueLicence(input: { bookId: string; userId: string; installationId: string }): Promise<Licence> {
  rateLimit(`licence:${input.userId}`, 60, 60 * 60 * 1000);
  const settings = await readBookSettings();
  const book = await bookById(input.bookId);
  // P10: a draft cannot be opened, but an archived book stays readable by whoever already owns it — the
  // entitlement check just below keeps everyone else out.
  if (book.status === 'DRAFT') throw new BooksError(404, 'BOOK_NOT_FOUND', 'বইটি পাওয়া যায়নি।');

  const entitlement = await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId: input.userId, bookId: book.id } } });
  if (!entitlement?.active) throw new BooksError(403, 'BOOK_NOT_OWNED', 'এই বইটি আপনার অ্যাকাউন্টে নেই।');

  // P12: count the owner's devices before saving this one, in one transaction. Only a new device over the
  // limit is refused; a device that already read the book keeps working and is just touched.
  if (settings.devicesPerAccount !== null) {
    const known = await prisma().bookDevice.findUnique({
      where: { userId_installationId: { userId: input.userId, installationId: input.installationId } },
      select: { id: true },
    });
    if (!known) {
      await prisma().$transaction(async (tx) => {
        const devices = await tx.bookDevice.count({ where: { userId: input.userId } });
        if (devices >= settings.devicesPerAccount!) {
          throw new BooksError(409, 'BOOK_DEVICE_LIMIT', `একটি অ্যাকাউন্টে সর্বোচ্চ ${settings.devicesPerAccount}টি ডিভাইসে বই খোলা যায়।`);
        }
        await tx.bookDevice.create({ data: { userId: input.userId, installationId: input.installationId } });
      });
    } else {
      await prisma().bookDevice.update({ where: { id: known.id }, data: { lastSeenAt: new Date() } });
    }
  } else {
    await prisma().bookDevice.upsert({
      where: { userId_installationId: { userId: input.userId, installationId: input.installationId } },
      create: { userId: input.userId, installationId: input.installationId },
      update: { lastSeenAt: new Date() },
    });
  }

  const file = book.currentFileId
    ? await prisma().bookFile.findUnique({ where: { id: book.currentFileId } })
    : null;
  if (!file?.packageKey || !file.keyWrapped) throw new BooksError(409, 'BOOK_NOT_READY', 'বইয়ের ফাইল এখনো প্রস্তুত নয়।');

  const manifest = (file.manifestJson ?? {}) as { pdf?: PackageManifest; text?: PackageManifest };
  return {
    bookId: book.id,
    fileId: file.id,
    version: file.version,
    contentKey: unwrapContentKey(file.keyWrapped).toString('base64'),
    manifest: { pdf: manifest.pdf ?? null, text: manifest.text ?? null },
    packagePath: `/api/mobile/books/${book.id}/package/pdf`,
    textPackagePath: file.textPackageKey ? `/api/mobile/books/${book.id}/package/text` : null,
    packageSize: file.packageSize === null ? null : Number(file.packageSize),
    downloadAllowed: book.downloadAllowed && settings.downloadsAllowed,
    screenshotBlock: book.access === 'PAID' && settings.screenshotBlockPaid,
    buyerMark: settings.buyerMarkOnPages,
    buyerMarkText: settings.buyerMarkOnPages ? await buyerMarkFor(input.userId, settings.buyerMarkKind) : null,
    doctorButton: settings.doctorButton,
  };
}

/** Q11: the mark never carries a full phone number — only the last four digits, or a short account code. */
export function maskBuyerPhone(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length < 4) return null;
  return `••••${digits.slice(-4)}`;
}

export function buyerCode(userId: string): string {
  return `PD-${userId.slice(-6).toUpperCase()}`;
}

async function buyerMarkFor(userId: string, kind: 'phone' | 'code'): Promise<string> {
  if (kind === 'code') return buyerCode(userId);
  const user = await prisma().user.findUnique({ where: { id: userId }, select: { phone: true } });
  return maskBuyerPhone(user?.phone) ?? buyerCode(userId);
}

/** A short-lived plain-text page, used by easy reading when the package is not downloaded yet. */
export async function pageText(bookId: string, page: number, userId: string) {
  const book = await bookById(bookId);
  const entitlement = await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId, bookId: book.id } } });
  if (!entitlement?.active) throw new BooksError(403, 'BOOK_NOT_OWNED', 'এই বইটি আপনার অ্যাকাউন্টে নেই।');
  if (!book.currentFileId) throw new BooksError(409, 'BOOK_NOT_READY', 'বইয়ের ফাইল প্রস্তুত নয়।');
  // P13: readers get text only after staff approved it. Editing the text sets the file back to DRAFT,
  // so the old approved package and approved text stay live until the new text is approved.
  const file = await prisma().bookFile.findUnique({ where: { id: book.currentFileId }, select: { textStatus: true } });
  if (file?.textStatus !== 'APPROVED') throw new BooksError(409, 'BOOK_TEXT_NOT_APPROVED', 'এই বইয়ের লেখা এখনো অনুমোদিত নয়।');
  const row = await prisma().bookPageText.findUnique({
    where: { fileId_pdfPage: { fileId: book.currentFileId, pdfPage: page } },
    select: { text: true, source: true },
  });
  if (!row) throw new BooksError(404, 'BOOK_PAGE_NOT_FOUND', 'পাতাটি পাওয়া যায়নি।');
  return row;
}

/** Review: only a reader who has the book may write one, one per book. */
export async function writeReview(input: { bookId: string; userId: string; stars: number; tags: string[]; text: string | null }) {
  const stars = Math.round(input.stars);
  if (!Number.isFinite(stars) || stars < 1 || stars > 5) throw new BooksError(422, 'VALIDATION_ERROR', '১ থেকে ৫ তারার মধ্যে দিন।');
  const book = await bookById(input.bookId);
  const entitlement = await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId: input.userId, bookId: book.id } } });
  if (!entitlement?.active) throw new BooksError(403, 'BOOK_NOT_OWNED', 'বইটি না নিয়ে মতামত দেওয়া যায় না।');
  return prisma().bookReview.upsert({
    where: { bookId_userId: { bookId: book.id, userId: input.userId } },
    create: { bookId: book.id, userId: input.userId, stars, tags: input.tags as never, text: input.text },
    update: { stars, tags: input.tags as never, text: input.text },
  });
}

export async function listReviews(bookId: string) {
  const book = await bookById(bookId);
  return prisma().bookReview.findMany({
    where: { bookId: book.id, hidden: false },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, stars: true, tags: true, text: true, createdAt: true },
  });
}

// ---------------------------------------------------------------------------
// Package bytes
// ---------------------------------------------------------------------------

async function fileForReader(bookId: string, userId: string) {
  const book = await bookById(bookId);
  const entitlement = await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId, bookId: book.id } } });
  if (!entitlement?.active) throw new BooksError(403, 'BOOK_NOT_OWNED', 'এই বইটি আপনার অ্যাকাউন্টে নেই।');
  const file = book.currentFileId ? await prisma().bookFile.findUnique({ where: { id: book.currentFileId } }) : null;
  if (!file) throw new BooksError(409, 'BOOK_NOT_READY', 'বইয়ের ফাইল প্রস্তুত নয়।');
  return { book, file };
}

/** A byte range of the encrypted package, for resume. Never decrypted here. */
export async function packageRange(input: { bookId: string; userId: string; part: 'pdf' | 'text'; range?: string }) {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'সংরক্ষণ ব্যবস্থা চালু নেই।');
  const { file } = await fileForReader(input.bookId, input.userId);
  const key = input.part === 'text' ? file.textPackageKey : file.packageKey;
  if (!key) throw new BooksError(404, 'BOOK_PACKAGE_NOT_FOUND', 'বইয়ের প্যাকেজ নেই।');
  const head = await storage.headObject(key);
  if (!head) throw new BooksError(404, 'BOOK_PACKAGE_NOT_FOUND', 'বইয়ের প্যাকেজ নেই।');
  const total = head.sizeBytes;
  const match = /^bytes=(\d*)-(\d*)$/.exec(input.range ?? '');
  let start = 0;
  let end = total - 1;
  if (match) {
    const [, s, e] = match;
    start = s ? Number(s) : Math.max(0, total - Number(e ?? 0));
    end = s && e ? Math.min(Number(e), total - 1) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) throw new BooksError(416, 'RANGE_NOT_SATISFIABLE', 'অনুরোধ করা অংশটি নেই।');
  }
  const buffer = await storage.getObjectRange(key, start, end);
  return { buffer, start, end, total, partial: Boolean(match) };
}

/** The sample: its own small PDF that holds only the sample pages. Guests may read it. */
export async function sampleBytes(bookId: string): Promise<Buffer> {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'সংরক্ষণ ব্যবস্থা চালু নেই।');
  const book = await bookById(bookId);
  const file = book.currentFileId ? await prisma().bookFile.findUnique({ where: { id: book.currentFileId } }) : null;
  if (!file?.sampleKey) throw new BooksError(404, 'BOOK_SAMPLE_NOT_FOUND', 'এই বইয়ের নমুনা নেই।');
  const parts: Buffer[] = [];
  for await (const chunk of await storage.getObjectStream(file.sampleKey)) parts.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(parts);
}

/** Staff preview picture of one page. */
export async function pageImageBytes(bookId: string, version: number, page: number): Promise<Buffer> {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'সংরক্ষণ ব্যবস্থা চালু নেই।');
  const parts: Buffer[] = [];
  for await (const chunk of await storage.getObjectStream(`books-pages/${bookId}/v${version}/${page}.jpg`)) parts.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(parts);
}

/** Cover bytes for the public cover route; private keys never leave the server. */
export async function coverBytes(bookId: string): Promise<Buffer> {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'সংরক্ষণ ব্যবস্থা চালু নেই।');
  const parts: Buffer[] = [];
  for await (const chunk of await storage.getObjectStream(`books-public/covers/${bookId}.jpg`)) parts.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(parts);
}

/** P7: the author import stored a storage key; the app needs a URL it can open instead. */
export function authorPhotoUrl(authorId: string, photoUrl: string | null): string | null {
  if (!photoUrl) return null;
  if (/^https?:\/\//i.test(photoUrl) || photoUrl.startsWith('/')) return photoUrl;
  return `/api/mobile/books/authors/${authorId}/photo`;
}

/** Author photo bytes for that URL; the private key never leaves the server. */
export async function authorPhotoBytes(authorId: string): Promise<Buffer> {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'সংরক্ষণ ব্যবস্থা চালু নেই।');
  const parts: Buffer[] = [];
  for await (const chunk of await storage.getObjectStream(`books-public/authors/${authorId}.jpg`)) parts.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(parts);
}

/** Server-side decryption of one chunk, used by the text search and by tests. */
export function decryptPackageChunk(key: Buffer, header: PackageHeader, index: number, chunkCount: number, frame: Buffer): Buffer {
  return decryptChunk(key, header, index, chunkCount, frame);
}
