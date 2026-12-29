/**
 * Offline sync (A9 `POST /sync`): progress, bookmarks and notes in one call. The newest client time
 * wins per item, and a delete stays a delete. When a new PDF version changes the page count, old
 * positions are marked "পাতা বদলে থাকতে পারে" instead of being moved silently (A10).
 */
import { authorPhotoUrl, bookById, cardsByAuthor } from './books.catalog.js';
import { BooksError, prisma } from './books.shared.js';

export interface SyncItem {
  clientId: string;
  pdfPage: number;
  printedPage?: number | null;
  percent?: number | null;
  text?: string;
  textRange?: unknown;
  colour?: string | null;
  label?: string | null;
  clientUpdatedAt: string;
  deleted?: boolean;
}

export interface SyncInput {
  bookId: string;
  progress?: SyncItem[];
  bookmarks?: SyncItem[];
  notes?: SyncItem[];
}

export interface SyncState {
  bookId: string;
  pageCount: number | null;
  pageCountChanged: boolean;
  progress: Array<Record<string, unknown>>;
  bookmarks: Array<Record<string, unknown>>;
  notes: Array<Record<string, unknown>>;
}

const time = (raw: string): Date => {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? new Date() : d;
};

export async function syncBook(input: SyncInput, userId: string): Promise<SyncState> {
  const book = await bookById(input.bookId);
  const entitlement = await prisma().bookEntitlement.findUnique({ where: { userId_bookId: { userId, bookId: book.id } } });
  if (!entitlement?.active) throw new BooksError(403, 'BOOK_NOT_OWNED', 'এই বইটি আপনার অ্যাকাউন্টে নেই।');
  if (!book.currentFileId) throw new BooksError(409, 'BOOK_NOT_READY', 'বইয়ের ফাইল প্রস্তুত নয়।');
  const file = await prisma().bookFile.findUnique({ where: { id: book.currentFileId }, select: { pageCount: true, version: true } });
  if (!file) throw new BooksError(409, 'BOOK_NOT_READY', 'বইয়ের ফাইল প্রস্তুত নয়।');

  const pageCount = file.pageCount;
  const total = (input.progress?.length ?? 0) + (input.bookmarks?.length ?? 0) + (input.notes?.length ?? 0);
  if (total > 500) throw new BooksError(413, 'SYNC_TOO_LARGE', 'একবারে অনেক পরিবর্তন পাঠানো হয়েছে।');

  // Progress: one row per client id; the newest client time wins.
  for (const item of input.progress ?? []) {
    if (!item.clientId) continue;
    const when = time(item.clientUpdatedAt);
    const existing = await prisma().bookProgress.findUnique({
      where: { userId_bookId_clientId: { userId, bookId: book.id, clientId: item.clientId } },
      select: { clientUpdatedAt: true },
    });
    if (existing && existing.clientUpdatedAt >= when) continue;
    const data = {
      pdfPage: Math.max(1, Math.round(item.pdfPage)),
      printedPage: item.printedPage ?? null,
      percent: item.percent ?? null,
      clientUpdatedAt: when,
      deleted: Boolean(item.deleted),
    };
    await prisma().bookProgress.upsert({
      where: { userId_bookId_clientId: { userId, bookId: book.id, clientId: item.clientId } },
      create: { userId, bookId: book.id, clientId: item.clientId, ...data },
      update: data,
    });
  }

  for (const item of input.bookmarks ?? []) {
    if (!item.clientId) continue;
    const when = time(item.clientUpdatedAt);
    const existing = await prisma().bookBookmark.findUnique({
      where: { userId_bookId_clientId: { userId, bookId: book.id, clientId: item.clientId } },
      select: { clientUpdatedAt: true },
    });
    if (existing && existing.clientUpdatedAt >= when) continue;
    const data = {
      pdfPage: Math.max(1, Math.round(item.pdfPage)),
      printedPage: item.printedPage ?? null,
      label: item.label ?? null,
      clientUpdatedAt: when,
      deleted: Boolean(item.deleted),
    };
    await prisma().bookBookmark.upsert({
      where: { userId_bookId_clientId: { userId, bookId: book.id, clientId: item.clientId } },
      create: { userId, bookId: book.id, clientId: item.clientId, ...data },
      update: data,
    });
  }

  for (const item of input.notes ?? []) {
    if (!item.clientId || typeof item.text !== 'string') continue;
    const when = time(item.clientUpdatedAt);
    const existing = await prisma().bookNote.findUnique({
      where: { userId_bookId_clientId: { userId, bookId: book.id, clientId: item.clientId } },
      select: { clientUpdatedAt: true },
    });
    if (existing && existing.clientUpdatedAt >= when) continue;
    const data = {
      pdfPage: Math.max(1, Math.round(item.pdfPage)),
      printedPage: item.printedPage ?? null,
      text: item.text.slice(0, 4000),
      textRange: (item.textRange ?? null) as never,
      colour: item.colour ?? null,
      clientUpdatedAt: when,
      deleted: Boolean(item.deleted),
    };
    await prisma().bookNote.upsert({
      where: { userId_bookId_clientId: { userId, bookId: book.id, clientId: item.clientId } },
      create: { userId, bookId: book.id, clientId: item.clientId, ...data },
      update: data,
    });
  }

  const [progress, bookmarks, notes] = await Promise.all([
    prisma().bookProgress.findMany({ where: { userId, bookId: book.id }, orderBy: { clientUpdatedAt: 'desc' } }),
    prisma().bookBookmark.findMany({ where: { userId, bookId: book.id }, orderBy: { pdfPage: 'asc' } }),
    prisma().bookNote.findMany({ where: { userId, bookId: book.id }, orderBy: { pdfPage: 'asc' } }),
  ]);
  const changed = (rows: Array<{ pdfPage: number; deleted: boolean }>) => rows.some((r) => !r.deleted && r.pdfPage > pageCount);
  return {
    bookId: book.id,
    pageCount,
    pageCountChanged: changed(progress) || changed(bookmarks) || changed(notes),
    progress: progress.map((p) => ({ ...p, clientUpdatedAt: p.clientUpdatedAt.toISOString() })),
    bookmarks: bookmarks.map((b) => ({ ...b, clientUpdatedAt: b.clientUpdatedAt.toISOString() })),
    notes: notes.map((n) => ({ ...n, clientUpdatedAt: n.clientUpdatedAt.toISOString() })),
  };
}

/** My books: everything taken, read or bought, newest activity first. */
export async function myBooks(userId: string) {
  const entitlements = await prisma().bookEntitlement.findMany({
    where: { userId, active: true },
    orderBy: { grantedAt: 'desc' },
  });
  const books = await prisma().book.findMany({
    where: { id: { in: entitlements.map((e) => e.bookId) } },
    select: {
      id: true, slug: true, titleBn: true, titleEn: true, coverUrl: true, access: true, pageCount: true,
      status: true, currentFileId: true, downloadAllowed: true, priceBdt: true,
      authors: { orderBy: { sortOrder: 'asc' }, select: { author: { select: { id: true, nameBn: true } } } },
    },
  });
  const bookById_ = new Map(books.map((b) => [b.id, b]));
  const rows = entitlements.flatMap((e) => {
    const b = bookById_.get(e.bookId);
    return b ? [{ entitlement: e, book: b }] : [];
  });
  const progress = await prisma().bookProgress.findMany({
    where: { userId, deleted: false, bookId: { in: rows.map((r) => r.book.id) } },
    orderBy: { clientUpdatedAt: 'desc' },
  });
  const byBook = new Map<string, (typeof progress)[number]>();
  for (const p of progress) if (!byBook.has(p.bookId)) byBook.set(p.bookId, p);
  const favorites = await prisma().bookFavorite.findMany({ where: { userId }, select: { bookId: true } });
  const favSet = new Set(favorites.map((f) => f.bookId));
  return rows.map(({ entitlement: e, book }) => {
    const p = byBook.get(book.id);
    return {
      id: book.id,
      title: book.titleBn,
      titleEn: book.titleEn,
      coverUrl: book.coverUrl,
      access: book.access,
      priceBdt: book.priceBdt ? Number(book.priceBdt) : null,
      pageCount: book.pageCount,
      author: book.authors[0]?.author.nameBn ?? null,
      source: e.source,
      favorite: favSet.has(book.id),
      // A hidden or archived book stays readable for people who already have it.
      stillReadable: book.status === 'PUBLISHED' || book.status === 'HIDDEN' || book.status === 'ARCHIVED',
      progress: p ? { pdfPage: p.pdfPage, printedPage: p.printedPage, percent: p.percent ? Number(p.percent) : null, at: p.clientUpdatedAt } : null,
    };
  });
}

export async function setFavorite(userId: string, bookId: string, on: boolean) {
  const book = await bookById(bookId);
  if (on) {
    await prisma().bookFavorite.upsert({
      where: { userId_bookId: { userId, bookId: book.id } },
      create: { userId, bookId: book.id },
      update: {},
    });
  } else {
    await prisma().bookFavorite.deleteMany({ where: { userId, bookId: book.id } });
  }
  return { favorite: on };
}

export async function setAuthorFollow(userId: string, authorId: string, on: boolean) {
  if (on) {
    await prisma().bookAuthorFollow.upsert({
      where: { userId_authorId: { userId, authorId } },
      create: { userId, authorId },
      update: {},
    });
  } else {
    await prisma().bookAuthorFollow.deleteMany({ where: { userId, authorId } });
  }
  return { following: on };
}

/** Author page (S07): books, follow state, and whether an active doctor is behind the name. */
export async function authorPage(authorId: string, userId: string | null) {
  const author = await prisma().bookAuthor.findUnique({
    where: { id: authorId },
    select: { id: true, nameBn: true, nameEn: true, title: true, degree: true, photoUrl: true, bio: true, doctorId: true },
  });
  if (!author) throw new BooksError(404, 'AUTHOR_NOT_FOUND', 'লেখককে পাওয়া যায়নি।');
  const books = await cardsByAuthor(authorId);
  const following = userId
    ? Boolean(await prisma().bookAuthorFollow.findUnique({ where: { userId_authorId: { userId, authorId } } }))
    : false;
  let doctorActive = false;
  if (author.doctorId) {
    const doctor = await prisma().doctorProfile.findUnique({ where: { id: author.doctorId }, select: { providerStatus: true } }).catch(() => null);
    doctorActive = doctor?.providerStatus === 'ACTIVE';
  }
  return {
    id: author.id,
    name: author.nameBn,
    nameEn: author.nameEn,
    title: author.title,
    degree: author.degree,
    photoUrl: authorPhotoUrl(author.id, author.photoUrl),
    bio: author.bio,
    following,
    doctorAvailable: doctorActive,
    books,
  };
}

/** A sign-out removes the entitlement keys from the phone; the server forgets the device too. */
export async function forgetDevices(userId: string): Promise<{ removed: number }> {
  const res = await prisma().bookDevice.deleteMany({ where: { userId } });
  return { removed: res.count };
}
