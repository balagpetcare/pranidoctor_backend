/**
 * Staff side of বইঘর: the section at /admin/books. Every handler goes through `requireAdminApiActor`
 * and one of the four book capabilities, answers with `jsonOk`/`jsonError`, and writes a row to
 * `BookChangeLog` (the ইতিহাস tab) for every change.
 *
 * Nothing here deletes a book somebody already received: only a draft is deleted, everything else is
 * archived (B5).
 */
import { randomUUID } from 'node:crypto';

import { toBengaliDigits } from './books.bijoy.js';
import { pageImageBytes } from './books.catalog.js';
import { enqueueBookPreparation } from './books.jobs.js';
import { approveText, buildPackagesForFile } from './books.packages.js';
import { readBookSettings, writeBookSetting, invalidateBookSettings, BOOK_SETTING_DEFAULTS } from './books.settings.js';
import { BooksError, prisma, slugify, numberOrNull } from './books.shared.js';
import { beginBookUpload, cancelBookUpload, cleanupStaleUploads, finishBookUpload, putBookUploadPart } from './books.upload.js';
import { requireAdminApiActor } from '../../legacy/web/lib/admin-auth/api-guard.js';
import { jsonError, jsonOk } from '../../legacy/web/lib/api-response.js';
import { assertAdminCan } from '../auth/permissions.registry.js';
import { getStorage } from '../media/storage/index.js';
import { isMultipartCapable } from '../media/storage/interfaces/multipart-storage.interface.js';

interface Ctx { params: Promise<Record<string, string>> }
type Capability = 'books.view' | 'books.manage' | 'books.publish' | 'books.finance';

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = (await request.json());
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
async function param(ctx: Ctx, key: string): Promise<string> {
  return (await ctx.params)[key] ?? '';
}
async function actorFor(request: Request, capability: Capability): Promise<{ id: string } | Response> {
  const guard = await requireAdminApiActor(request);
  if (!guard.ok) return guard.response;
  const denied = assertAdminCan(guard.actor, capability);
  if (denied) return denied;
  if (!isMultipartCapable(getStorage()) && capability !== 'books.view') {
    // Reads still work; writing a book needs the multipart-capable storage driver.
  }
  return { id: guard.actor.id };
}

const str = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.trim().slice(0, max) || null : null);
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : numberOrNull(v));

async function syncRightsBlocker(bookId: string, actorId: string): Promise<void> {
  const activeRights = await prisma().bookRights.count({ where: { bookId, status: 'ACTIVE' } });
  const open = await prisma().bookIssue.findFirst({ where: { bookId, code: 'NO_RIGHTS', severity: 'BLOCKER', acceptedAt: null } });
  if (activeRights > 0) {
    if (open) {
      await prisma().bookIssue.delete({ where: { id: open.id } });
      await logChange(bookId, actorId, 'RIGHTS_BLOCKER_CLOSED', { issueId: open.id, code: 'NO_RIGHTS' });
    }
    return;
  }
  if (!open) {
    const issue = await prisma().bookIssue.create({ data: { bookId, code: 'NO_RIGHTS', severity: 'BLOCKER', message: 'অনুমতির কাগজ যোগ করা হয়নি।' } });
    await logChange(bookId, actorId, 'RIGHTS_BLOCKER_OPENED', { issueId: issue.id, code: 'NO_RIGHTS' });
  }
}

async function logChange(bookId: string | null, actorId: string | null, action: string, detail?: unknown): Promise<void> {
  await prisma().bookChangeLog.create({ data: { bookId, actorId, action, detail: (detail ?? null) as never } });
}

const FILE_FIELDS = {
  id: true,
  version: true,
  status: true,
  pageCount: true,
  textStatus: true,
  packageKey: true,
  textPackageKey: true,
} as const;

/**
 * P3: every staff action works on one explicit file. When staff pass the file id shown on screen it is
 * used after a same-book check; otherwise the book's current file; otherwise its newest upload. This
 * removes the old mix where the contents saved on `currentFileId` but sample/text/preview used newest.
 */
async function resolveBookFile(bookId: string, requested?: string | null): Promise<{ id: string; version: number; status: string; pageCount: number; textStatus: string; packageKey: string | null; textPackageKey: string | null } | null> {
  if (requested) {
    const file = await prisma().bookFile.findFirst({ where: { id: requested, bookId }, select: FILE_FIELDS });
    return file ?? null;
  }
  const book = await prisma().book.findUnique({ where: { id: bookId }, select: { currentFileId: true } });
  if (book?.currentFileId) {
    const file = await prisma().bookFile.findFirst({ where: { id: book.currentFileId, bookId }, select: FILE_FIELDS });
    if (file) return file;
  }
  return prisma().bookFile.findFirst({ where: { bookId }, orderBy: { version: 'desc' }, select: FILE_FIELDS });
}

// ---------------------------------------------------------------------------
// List and create (W01, W02)
// ---------------------------------------------------------------------------

export async function handleAdminBooksList(request: Request): Promise<Response> {
  const actor = await actorFor(request, 'books.view');
  if (actor instanceof Response) return actor;
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') ?? '').trim();
  const status = url.searchParams.get('status') ?? '';
  const subject = url.searchParams.get('subject') ?? '';
  const sort = url.searchParams.get('sort') ?? 'new';
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1);
  const pageSize = Math.min(50, Math.max(5, Number(url.searchParams.get('pageSize') ?? 20) || 20));

  const where = {
    ...(status ? { status: status as never } : {}),
    ...(subject ? { subjects: { some: { subject: { slug: subject } } } } : {}),
    ...(q
      ? {
          OR: [
            { titleBn: { contains: q, mode: 'insensitive' as const } },
            { titleEn: { contains: q, mode: 'insensitive' as const } },
            { slug: { contains: q, mode: 'insensitive' as const } },
          ],
        }
      : {}),
  };
  const orderBy =
    sort === 'name' ? { titleBn: 'asc' as const } : sort === 'old' ? { createdAt: 'asc' as const } : { createdAt: 'desc' as const };

  const [rows, total, counts, subjects] = await Promise.all([
    prisma().book.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, slug: true, titleBn: true, titleEn: true, coverUrl: true, status: true, access: true,
        priceBdt: true, pageCount: true, isPinned: true, publishedAt: true, createdAt: true, currentFileId: true,
        authors: { orderBy: { sortOrder: 'asc' }, select: { author: { select: { id: true, nameBn: true } } } },
        subjects: { select: { subject: { select: { id: true, nameBn: true, slug: true } } } },
      },
    }),
    prisma().book.count({ where }),
    prisma().book.groupBy({ by: ['status'], _count: true }),
    prisma().bookSubject.findMany({ orderBy: { sortOrder: 'asc' }, select: { id: true, slug: true, nameBn: true, kind: true, active: true } }),
  ]);
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, c._count]));
  return jsonOk({
    items: rows.map((b) => ({
      ...b,
      priceBdt: numberOrNull(b.priceBdt),
      author: b.authors[0]?.author.nameBn ?? null,
      subjects: b.subjects.map((s) => s.subject),
    })),
    total,
    page,
    pageSize,
    counts: {
      all: counts.reduce((n, c) => n + c._count, 0),
      DRAFT: byStatus['DRAFT'] ?? 0,
      READY: byStatus['READY'] ?? 0,
      PUBLISHED: byStatus['PUBLISHED'] ?? 0,
      HIDDEN: byStatus['HIDDEN'] ?? 0,
      ARCHIVED: byStatus['ARCHIVED'] ?? 0,
    },
    subjects,
  });
}

export async function handleAdminBookCreate(request: Request): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const input = await body(request);
  const titleBn = str(input['titleBn'], 240);
  if (!titleBn) return jsonError('VALIDATION_ERROR', 'বইয়ের নাম দিন।', 422);
  const slugBase = str(input['slug'], 140) ?? slugify(titleBn);
  let slug = slugBase;
  for (let i = 2; await prisma().book.findUnique({ where: { slug } }); i += 1) slug = `${slugBase}-${i}`;
  const authorIds = Array.isArray(input['authorIds']) ? (input['authorIds'] as unknown[]).map(String).filter(Boolean).slice(0, 12) : [];
  const subjectIds = Array.isArray(input['subjectIds']) ? (input['subjectIds'] as unknown[]).map(String).filter(Boolean).slice(0, 12) : [];
  const coverUrl = str(input['coverUrl'], 500);
  const coverKey = str(input['coverKey'], 500);
  // P5: the book, its authors and its subjects are one write; a failed link rolls the book back instead
  // of leaving a half-created row the form cannot fix.
  const book = await prisma().$transaction(async (tx) => {
    const created = await tx.book.create({
      data: {
        slug,
        titleBn,
        titleEn: str(input['titleEn'], 240),
        subtitle: str(input['subtitle'], 400),
        description: str(input['description'], 20000),
        language: str(input['language'], 8) ?? 'bn',
        access: input['access'] === 'PAID' ? 'PAID' : 'FREE',
        priceBdt: num(input['priceBdt']) === null ? null : Number(num(input['priceBdt'])).toFixed(2),
        coverUrl,
        coverKey,
        createdById: actor.id,
        updatedById: actor.id,
      },
    });
    if (authorIds.length) {
      await tx.bookAuthorLink.createMany({ data: authorIds.map((authorId, i) => ({ bookId: created.id, authorId, sortOrder: i })), skipDuplicates: true });
    }
    if (subjectIds.length) {
      await tx.bookSubjectLink.createMany({ data: subjectIds.map((subjectId, i) => ({ bookId: created.id, subjectId, sortOrder: i })), skipDuplicates: true });
    }
    return created;
  });
  await logChange(book.id, actor.id, 'CREATED', { slug, authors: authorIds.length, subjects: subjectIds.length });
  return jsonOk({ id: book.id, slug: book.slug }, { status: 201 });
}

// ---------------------------------------------------------------------------
// One book (W03, W04, W05, reviews, history)
// ---------------------------------------------------------------------------

export async function handleAdminBookGet(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.view');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const book = await prisma().book.findUnique({
    where: { id },
    include: {
      authors: { orderBy: { sortOrder: 'asc' }, include: { author: true } },
      subjects: { include: { subject: true } },
      files: { orderBy: { version: 'desc' } },
    },
  });
  if (!book) return jsonError('NOT_FOUND', 'বইটি পাওয়া যায়নি।', 404);
  const current = book.files.find((f) => f.id === book.currentFileId) ?? book.files[0] ?? null;
  const { files: _files, ...bookWithoutFiles } = book;
  const [issues, rights, toc, reviews, changes, settings] = await Promise.all([
    prisma().bookIssue.findMany({ where: { bookId: id }, orderBy: { createdAt: 'desc' } }),
    prisma().bookRights.findMany({ where: { bookId: id }, orderBy: { createdAt: 'desc' } }),
    current ? prisma().bookTocEntry.findMany({ where: { fileId: current.id }, orderBy: { sortOrder: 'asc' } }) : Promise.resolve([]),
    prisma().bookReview.findMany({ where: { bookId: id }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma().bookChangeLog.findMany({ where: { bookId: id }, orderBy: { createdAt: 'desc' }, take: 100 }),
    readBookSettings(),
  ]);
  return jsonOk({
    book: { ...bookWithoutFiles, priceBdt: numberOrNull(book.priceBdt) },
    currentFile: current ? { ...current, sizeBytes: Number(current.sizeBytes), packageSize: current.packageSize === null ? null : Number(current.packageSize) } : null,
    files: book.files.map((f) => ({ ...f, sizeBytes: Number(f.sizeBytes), packageSize: f.packageSize === null ? null : Number(f.packageSize) })),
    issues,
    rights,
    toc,
    reviews,
    changes,
    settings,
    textStatus: current?.textStatus ?? 'NONE',
    capability: actor,
  });
}

export async function handleAdminBookUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const book = await prisma().book.findUnique({ where: { id } });
  if (!book) return jsonError('NOT_FOUND', 'বইটি পাওয়া যায়নি।', 404);
  const input = await body(request);
  const money = num(input['priceBdt']);
  const data: Record<string, unknown> = {
    updatedById: actor.id,
    ...(typeof input['titleBn'] === 'string' ? { titleBn: str(input['titleBn'], 240) ?? book.titleBn } : {}),
    ...(typeof input['titleEn'] === 'string' ? { titleEn: str(input['titleEn'], 240) } : {}),
    ...(typeof input['subtitle'] === 'string' ? { subtitle: str(input['subtitle'], 400) } : {}),
    ...(typeof input['description'] === 'string' ? { description: str(input['description'], 20000) } : {}),
    ...(input['access'] === 'PAID' || input['access'] === 'FREE' ? { access: input['access'] } : {}),
    ...(typeof input['language'] === 'string' ? { language: str(input['language'], 8) ?? 'bn' } : {}),
    ...(input['isPinned'] !== undefined ? { isPinned: Boolean(input['isPinned']) } : {}),
    ...(input['isNew'] !== undefined ? { isNew: Boolean(input['isNew']) } : {}),
    ...(input['downloadAllowed'] !== undefined ? { downloadAllowed: Boolean(input['downloadAllowed']) } : {}),
    ...(input['sortOrder'] !== undefined ? { sortOrder: Math.round(Number(input['sortOrder']) || 0) } : {}),
    ...(input['coverUrl'] !== undefined ? { coverUrl: str(input['coverUrl'], 500), coverKey: str(input['coverKey'], 500) } : {}),
    ...(money !== null ? { priceBdt: money.toFixed(2) } : {}),
    ...(input['priceBdt'] === null ? { priceBdt: null } : {}),
  };
  const updated = await prisma().book.update({ where: { id }, data: data as never });

  // P5: re-linking authors/subjects is one write and never swallows an error; a bad id fails the call
  // instead of silently leaving the form and the database out of step.
  if (Array.isArray(input['authorIds']) || Array.isArray(input['subjectIds'])) {
    await prisma().$transaction(async (tx) => {
      if (Array.isArray(input['authorIds'])) {
        await tx.bookAuthorLink.deleteMany({ where: { bookId: id } });
        const ids = (input['authorIds'] as unknown[]).map(String).filter(Boolean).slice(0, 12);
        if (ids.length) await tx.bookAuthorLink.createMany({ data: ids.map((authorId, i) => ({ bookId: id, authorId, sortOrder: i })), skipDuplicates: true });
      }
      if (Array.isArray(input['subjectIds'])) {
        await tx.bookSubjectLink.deleteMany({ where: { bookId: id } });
        const ids = (input['subjectIds'] as unknown[]).map(String).filter(Boolean).slice(0, 12);
        if (ids.length) await tx.bookSubjectLink.createMany({ data: ids.map((subjectId, i) => ({ bookId: id, subjectId, sortOrder: i })), skipDuplicates: true });
      }
    });
  }
  await logChange(id, actor.id, 'UPDATED', Object.keys(data));
  return jsonOk({ book: { ...updated, priceBdt: numberOrNull(updated.priceBdt) } });
}

/** B5: delete only a draft nobody ever received; everything else is archived. */
export async function handleAdminBookDelete(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const book = await prisma().book.findUnique({ where: { id }, select: { id: true, status: true } });
  if (!book) return jsonError('NOT_FOUND', 'বইটি পাওয়া যায়নি।', 404);
  const received = await prisma().bookEntitlement.count({ where: { bookId: id } });
  const orders = await prisma().bookOrder.count({ where: { bookId: id } });
  if (book.status !== 'DRAFT' || received > 0 || orders > 0) {
    return jsonError('BOOK_NOT_DELETABLE', 'শুধু কেউ না পাওয়া খসড়া বই মোছা যায়। এটি আর্কাইভ করুন।', 409);
  }
  await prisma().book.delete({ where: { id } });
  await logChange(null, actor.id, 'DELETED', { bookId: id });
  return jsonOk({ deleted: true });
}

export async function handleAdminBookStatus(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.publish');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const input = await body(request);
  const action = String(input['action'] ?? '');
  const book = await prisma().book.findUnique({ where: { id }, include: { files: { orderBy: { version: 'desc' } } } });
  if (!book) return jsonError('NOT_FOUND', 'বইটি পাওয়া যায়নি।', 404);
  const current = book.files.find((f) => f.id === book.currentFileId) ?? book.files[0] ?? null;

  if (action === 'publish') {
    const checklist = await publishChecklist(book.id);
    if (!checklist.ok) return jsonError('BOOK_NOT_READY', 'প্রকাশের আগে বাকি কাজ আছে।', 409, { checklist: checklist.items });
    if (!current) return jsonError('BOOK_NOT_READY', 'বইয়ের ফাইল প্রস্তুত নয়।', 409);
    // P4: build the package before the status changes, always for the PDF and for the text only once
    // approved. The status is written last, so a package failure leaves the book unpublishable.
    try {
      if (!current.packageKey || (current.textStatus === 'APPROVED' && !current.textPackageKey)) {
        await buildPackagesForFile(current.id);
      }
    } catch (error) {
      return uploadError(error);
    }
    const built = await prisma().bookFile.findUnique({ where: { id: current.id }, select: { packageKey: true } });
    if (!built?.packageKey) return jsonError('BOOK_PACKAGE_MISSING', 'বইয়ের প্যাকেজ তৈরি হয়নি; প্রকাশ করা যায়নি।', 409);
    await prisma().book.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: book.publishedAt ?? new Date(), updatedById: actor.id } });
    await logChange(id, actor.id, 'PUBLISHED', { version: current.version ?? null });
    return jsonOk({ status: 'PUBLISHED' });
  }
  if (action === 'hide') {
    await prisma().book.update({ where: { id }, data: { status: 'HIDDEN', updatedById: actor.id } });
    await logChange(id, actor.id, 'HIDDEN', { reason: input['reason'] ?? null });
    return jsonOk({ status: 'HIDDEN' });
  }
  if (action === 'archive') {
    await prisma().book.update({ where: { id }, data: { status: 'ARCHIVED', updatedById: actor.id } });
    await logChange(id, actor.id, 'ARCHIVED', { reason: input['reason'] ?? null });
    return jsonOk({ status: 'ARCHIVED' });
  }
  if (action === 'ready') {
    await prisma().book.update({ where: { id }, data: { status: 'READY', updatedById: actor.id } });
    await logChange(id, actor.id, 'MARKED_READY', {});
    return jsonOk({ status: 'READY' });
  }
  return jsonError('VALIDATION_ERROR', 'অজানা কাজ।', 422);
}

/** B4: one checklist behind the publish button. */
export async function publishChecklist(bookId: string): Promise<{ ok: boolean; items: Array<{ key: string; done: boolean; message: string; href: string }> }> {
  const book = await prisma().book.findUnique({
    where: { id: bookId },
    include: { files: { orderBy: { version: 'desc' } }, authors: true, _count: { select: { subjects: true } } },
  });
  if (!book) throw new BooksError(404, 'NOT_FOUND', 'বইটি পাওয়া যায়নি।');
  const current = book.files.find((f) => f.id === book.currentFileId) ?? book.files[0] ?? null;
  const blockers = await prisma().bookIssue.count({ where: { bookId, severity: 'BLOCKER', acceptedAt: null } });
  const rights = await prisma().bookRights.count({ where: { bookId, status: 'ACTIVE' } });
  const items = [
    { key: 'file', done: Boolean(current && current.status === 'READY'), message: 'PDF প্রস্তুত', href: `/admin/books/${bookId}?tab=pdf` },
    { key: 'package', done: Boolean(current && (current.packageKey || current.status === 'READY')), message: 'প্যাকেজ তৈরি হবে প্রকাশে', href: `/admin/books/${bookId}?tab=pdf` },
    { key: 'contents', done: Boolean(current && (await prisma().bookTocEntry.count({ where: { fileId: current.id } })) > 0), message: 'সূচি যাচাই করা', href: `/admin/books/${bookId}?tab=toc` },
    { key: 'rights', done: rights > 0, message: 'অনুমতির কাগজ', href: `/admin/books/${bookId}?tab=info` },
    { key: 'cover', done: Boolean(book.coverUrl || book.coverKey), message: 'প্রচ্ছদ', href: `/admin/books/${bookId}?tab=info` },
    { key: 'author', done: book.authors.length > 0, message: 'লেখক', href: `/admin/books/${bookId}?tab=info` },
    { key: 'price', done: book.access === 'FREE' || book.priceBdt !== null, message: 'দাম', href: `/admin/books/${bookId}?tab=info` },
    { key: 'blockers', done: blockers === 0, message: 'খোলা বাধা নেই', href: `/admin/books/${bookId}?tab=pdf` },
  ];
  return { ok: items.every((i) => i.done), items };
}

export async function handleAdminBookPublishCheck(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.view');
  if (actor instanceof Response) return actor;
  return jsonOk(await publishChecklist(await param(ctx, 'id')));
}

// ---------------------------------------------------------------------------
// Upload (W02/W03): parts of 8 MB, resume by asking for the missing part numbers.
// The work itself lives in books.upload.ts, which the import script calls too.
// ---------------------------------------------------------------------------

function uploadError(error: unknown): Response {
  if (error instanceof BooksError) return jsonError(error.code, error.message, error.status, error.details);
  return jsonError('INTERNAL_ERROR', 'কিছু একটা ভুল হয়েছে।', 500);
}

export async function handleAdminBookUploadStart(request: Request): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const input = await body(request);
  try {
    return jsonOk(
      await beginBookUpload({
        bookId: String(input['bookId'] ?? ''),
        fileName: str(input['fileName'], 240) ?? 'book.pdf',
        sizeBytes: Number(input['sizeBytes'] ?? 0),
        actorId: actor.id,
      }),
      { status: 201 },
    );
  } catch (error) {
    return uploadError(error);
  }
}

export async function handleAdminBookUploadPart(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  try {
    return jsonOk(
      await putBookUploadPart({
        fileId: await param(ctx, 'fileId'),
        partNumber: Number(await param(ctx, 'part')),
        body: Buffer.from(await request.arrayBuffer()),
      }),
    );
  } catch (error) {
    return uploadError(error);
  }
}

export async function handleAdminBookUploadComplete(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  try {
    return jsonOk(await finishBookUpload({ fileId: await param(ctx, 'fileId'), actorId: actor.id }));
  } catch (error) {
    return uploadError(error);
  }
}

export async function handleAdminBookUploadCancel(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  try {
    return jsonOk(await cancelBookUpload({ fileId: await param(ctx, 'fileId'), actorId: actor.id }));
  } catch (error) {
    return uploadError(error);
  }
}

export async function handleAdminBookUploadCleanup(request: Request): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  return jsonOk(await cleanupStaleUploads(actor.id));
}

// P7: one small file (a cover picture, an author photo, or a rights document) uploads straight to
// the shared media storage and comes back as an openable URL. The type and size are checked here, so
// the browser preview and the author photo both point at a real, served file.
const MEDIA_IMAGE = { mimes: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 8 * 1024 * 1024 };
const MEDIA_DOC = {
  mimes: ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  maxBytes: 20 * 1024 * 1024,
};
const MEDIA_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

export async function handleAdminBookMediaUpload(request: Request): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const url = new URL(request.url);
  const purpose = url.searchParams.get('purpose') === 'document' ? 'document' : 'image';
  const policy = purpose === 'document' ? MEDIA_DOC : MEDIA_IMAGE;
  const mime = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!policy.mimes.includes(mime)) return jsonError('MEDIA_TYPE', 'এই ধরনের ফাইল নেওয়া হয় না।', 415);
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length === 0) return jsonError('MEDIA_EMPTY', 'ফাইলটি খালি।', 422);
  if (bytes.length > policy.maxBytes) return jsonError('MEDIA_TOO_LARGE', 'ফাইলটি অনেক বড়।', 413);
  const storage = getStorage();
  if (!isMultipartCapable(storage)) return jsonError('BOOK_STORAGE_NO_MULTIPART', 'ছবি রাখার জায়গা প্রস্তুত নয় (S3/MinIO)।', 503);
  const ext = MEDIA_EXT[mime] ?? 'bin';
  const name = `${randomUUID()}.${ext}`;
  const key = `books-public/media/${name}`;
  await storage.putObjectStream({ key, body: bytes, contentType: mime, contentLength: bytes.length, cacheControl: 'public, max-age=31536000' });
  return jsonOk({ url: `/api/mobile/books/media/${name}`, name, mime, size: bytes.length }, { status: 201 });
}

export async function bookMediaBytes(name: string): Promise<{ bytes: Buffer; contentType: string }> {
  if (!/^[A-Za-z0-9-]+\.[A-Za-z0-9]{1,8}$/.test(name)) throw new BooksError(404, 'MEDIA_NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।');
  const storage = getStorage();
  if (!isMultipartCapable(storage)) throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'ছবি রাখার জায়গা প্রস্তুত নয় (S3/MinIO)।');
  const ext = name.split('.').pop()!.toLowerCase();
  const contentType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp'
    : ext === 'pdf' ? 'application/pdf' : ext === 'doc' ? 'application/msword'
    : ext === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'image/jpeg';
  const parts: Buffer[] = [];
  for await (const chunk of await storage.getObjectStream(`books-public/media/${name}`)) parts.push(Buffer.from(chunk as Buffer));
  return { bytes: Buffer.concat(parts), contentType };
}

export async function handleAdminBookPrepare(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.publish');
  if (actor instanceof Response) return actor;
  const fileId = await param(ctx, 'id');
  const input = await body(request);
  const file = await prisma().bookFile.findUnique({ where: { id: fileId } });
  if (!file) return jsonError('NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।', 404);
  if (file.status === 'PREPARING') return jsonError('BOOK_ALREADY_RUNNING', 'প্রস্তুতি এখন চলছে।', 409);
  await enqueueBookPreparation({
    fileId,
    ...(input['replaceToc'] ? { replaceToc: true } : {}),
    ...(Array.isArray(input['samplePages']) ? { samplePages: input['samplePages'] as [number, number] } : {}),
  });
  await logChange(file.bookId, actor.id, 'PREPARE_QUEUED', { fileId });
  return jsonOk({ queued: true });
}

export async function handleAdminBookPreviewPage(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.view');
  if (actor instanceof Response) return actor;
  const bookId = await param(ctx, 'id');
  const page = Math.max(1, Number(await param(ctx, 'page')) || 1);
  const url = new URL(request.url);
  const fileId = url.searchParams.get('fileId');
  const version = Number(url.searchParams.get('version') ?? '0') || undefined;
  // P3: the explicit file (from the id on screen) wins; `version` stays for old links.
  let file: { version: number } | null = null;
  if (fileId) {
    file = await prisma().bookFile.findFirst({ where: { id: fileId, bookId }, select: { version: true } });
  } else if (version) {
    file = await prisma().bookFile.findFirst({ where: { bookId, version }, select: { version: true } });
  } else {
    const current = await resolveBookFile(bookId, null);
    file = current ? { version: current.version } : null;
  }
  if (!file) return jsonError('NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।', 404);
  try {
    const bytes = await pageImageBytes(bookId, file.version, page);
    return new Response(bytes, {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=60' },
    });
  } catch {
    return jsonError('NOT_FOUND', 'এই পাতার ছবি নেই।', 404);
  }
}

// ---------------------------------------------------------------------------
// Contents, sample and issues (W04/W05, B3)
// ---------------------------------------------------------------------------

export async function handleAdminBookTocUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const input = await body(request);
  const requested = typeof input['fileId'] === 'string' ? input['fileId'] : null;
  const file = await resolveBookFile(id, requested);
  if (!file) return jsonError('BOOK_NOT_READY', 'বইয়ের ফাইল প্রস্তুত নয়।', 409);
  const fileId = file.id;

  // P9: the offset is the final pdfPage. Shift once and remember each new value, so the entries loop
  // below cannot write the old pdfPage back over it.
  const shifted = new Map<string, number>();
  if (input['offset'] !== undefined && Array.isArray(input['applyTo'])) {
    const offset = Math.round(Number(input['offset']) || 0);
    const ids = (input['applyTo'] as unknown[]).map(String);
    const rows = await prisma().bookTocEntry.findMany({ where: { fileId, id: { in: ids } } });
    for (const row of rows) {
      if (row.printedPage === null) continue;
      const pdfPage = row.printedPage + offset;
      shifted.set(row.id, pdfPage);
      await prisma().bookTocEntry.update({ where: { id: row.id }, data: { pdfPage } });
    }
    await logChange(id, actor.id, 'TOC_OFFSET', { offset, count: rows.length });
  }

  const entries = Array.isArray(input['entries']) ? (input['entries'] as Record<string, unknown>[]) : [];
  for (const [index, entry] of entries.entries()) {
    const rawId = typeof entry['id'] === 'string' ? entry['id'].trim() : '';
    // P8: `new-123` (or any id without a matching row) is a create, not a hidden failed update.
    const isNew = !rawId || rawId.startsWith('new-');
    const entryId = isNew ? null : rawId;
    const data = {
      parentId: typeof entry['parentId'] === 'string' && entry['parentId'] ? entry['parentId'] : null,
      sortOrder: Number.isFinite(Number(entry['sortOrder'])) ? Number(entry['sortOrder']) : index,
      chapterLabel: str(entry['chapterLabel'], 40),
      title: str(entry['title'], 300) ?? 'শিরোনামহীন',
      printedPage: num(entry['printedPage']),
      pdfPage: entryId && shifted.has(entryId) ? shifted.get(entryId)! : num(entry['pdfPage']),
      isSample: Boolean(entry['isSample']),
      isEmergency: Boolean(entry['isEmergency']),
    };
    if (entryId) {
      // A real id that belongs to a different file (or none) is refused, never silently dropped.
      const owned = await prisma().bookTocEntry.findFirst({ where: { id: entryId, fileId }, select: { id: true } });
      if (!owned) return jsonError('TOC_ENTRY_FOREIGN_ID', 'এই সূচি লাইনটি এই ফাইলের নয়।', 409, { id: entryId });
      await prisma().bookTocEntry.update({ where: { id: entryId }, data });
    } else {
      await prisma().bookTocEntry.create({ data: { fileId, ...data } });
    }
  }
  if (Array.isArray(input['deleteIds'])) {
    await prisma().bookTocEntry.deleteMany({ where: { fileId, id: { in: (input['deleteIds'] as unknown[]).map(String) } } });
  }
  // P14: the sample window the entries say is the one that counts; clear stale flags first, then set.
  const anySample = entries.some((e) => Boolean(e['isSample']));
  if (anySample) {
    await prisma().bookTocEntry.updateMany({ where: { fileId }, data: { isSample: false } });
    for (const entry of entries) {
      if (!entry['isSample']) continue;
      const rawId = typeof entry['id'] === 'string' ? entry['id'].trim() : '';
      if (rawId && !rawId.startsWith('new-')) await prisma().bookTocEntry.update({ where: { id: rawId }, data: { isSample: true } }).catch(() => undefined);
      else if (Number.isFinite(Number(entry['pdfPage']))) await prisma().bookTocEntry.updateMany({ where: { fileId, pdfPage: Number(entry['pdfPage']) }, data: { isSample: true } });
    }
  }
  await logChange(id, actor.id, 'TOC_UPDATED', { entries: entries.length });
  return jsonOk({ fileId, toc: await prisma().bookTocEntry.findMany({ where: { fileId }, orderBy: { sortOrder: 'asc' } }) });
}

export async function handleAdminBookSampleUpdate(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.publish');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const input = await body(request);
  const requested = typeof input['fileId'] === 'string' ? input['fileId'] : null;
  const file = await resolveBookFile(id, requested);
  if (!file) return jsonError('NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।', 404);
  const from = num(input['samplePageFrom']);
  const to = num(input['samplePageTo']);
  if (from !== null && to !== null) {
    // P14: the printed range decides the sample window; the job clears stale isSample flags.
    await prisma().bookFile.update({ where: { id: file.id }, data: { samplePageFrom: from, samplePageTo: to } });
    await enqueueBookPreparation({ fileId: file.id, samplePages: [from, to] });
  }
  if (typeof input['approveText'] === 'boolean' && input['approveText']) {
    await approveText(file.id, actor.id);
  }
  if (Array.isArray(input['pages']) && input['pages'].length) {
    const pages = (input['pages'] as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    await prisma().bookTocEntry.updateMany({ where: { fileId: file.id }, data: { isSample: false } });
    for (const page of pages) {
      const entry = await prisma().bookTocEntry.findFirst({ where: { fileId: file.id, pdfPage: page } });
      if (entry) await prisma().bookTocEntry.update({ where: { id: entry.id }, data: { isSample: true } });
    }
    await enqueueBookPreparation({ fileId: file.id, samplePages: [Math.min(...pages), Math.max(...pages)] });
  }
  await logChange(id, actor.id, 'SAMPLE_UPDATED', { fileId: file.id, from, to });
  return jsonOk({ queued: true, fileId: file.id });
}

export async function handleAdminBookPageText(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
  const file = await resolveBookFile(id, url.searchParams.get('fileId'));
  if (!file) return jsonError('NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।', 404);
  if (request.method === 'GET') {
    const row = await prisma().bookPageText.findUnique({ where: { fileId_pdfPage: { fileId: file.id, pdfPage: page } } });
    return jsonOk({ page, text: row?.text ?? '', source: row?.source ?? 'NONE', fileId: file.id });
  }
  const input = await body(request);
  const text = typeof input['text'] === 'string' ? input['text'] : '';
  const row = await prisma().bookPageText.upsert({
    where: { fileId_pdfPage: { fileId: file.id, pdfPage: page } },
    create: { fileId: file.id, pdfPage: page, text, source: 'UNICODE', editedById: actor.id },
    update: { text, editedById: actor.id },
  });
  await prisma().bookFile.update({ where: { id: file.id }, data: { textStatus: 'DRAFT' } });
  await logChange(id, actor.id, 'PAGE_TEXT_EDITED', { page, fileId: file.id });
  return jsonOk({ page: row.pdfPage, fileId: file.id });
}

export async function handleAdminBookIssueAccept(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const issueId = await param(ctx, 'issueId');
  const input = await body(request);
  const issue = await prisma().bookIssue.findUnique({ where: { id: issueId } });
  if (!issue) return jsonError('NOT_FOUND', 'সমস্যাটি পাওয়া যায়নি।', 404);
  const note = str(input['note'], 500);
  if (issue.severity === 'BLOCKER') {
    // A blocker stops publishing; the only way past it is fixing the file, except the local test import.
    return jsonError('BOOK_BLOCKER_NOT_ACCEPTABLE', 'বাধা সমস্যা গ্রহণ করা যায় না; ফাইল ঠিক করতে হবে।', 409);
  }
  if (!note) return jsonError('VALIDATION_ERROR', 'সতর্কতা গ্রহণের কারণ লিখুন।', 422);
  await prisma().bookIssue.update({ where: { id: issueId }, data: { acceptedById: actor.id, acceptedNote: note, acceptedAt: new Date() } });
  await logChange(issue.bookId, actor.id, 'ISSUE_ACCEPTED', { issueId, code: issue.code });
  return jsonOk({ accepted: true });
}

export async function handleAdminBookTextApprove(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.publish');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const input = await body(request);
  const file = await resolveBookFile(id, typeof input['fileId'] === 'string' ? input['fileId'] : null);
  if (!file) return jsonError('NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।', 404);
  await approveText(file.id, actor.id);
  return jsonOk({ textStatus: 'APPROVED', fileId: file.id });
}

export async function handleAdminBookReviews(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const url = new URL(request.url);
  const reviewId = url.searchParams.get('reviewId');
  if (request.method !== 'GET' && reviewId) {
    const input = await body(request);
    const hidden = Boolean(input['hidden']);
    await prisma().bookReview.update({ where: { id: reviewId }, data: { hidden, hiddenReason: str(input['reason'], 300) } });
    await logChange(id, actor.id, hidden ? 'REVIEW_HIDDEN' : 'REVIEW_SHOWN', { reviewId, reason: input['reason'] ?? null });
    return jsonOk({ hidden });
  }
  return jsonOk({ items: await prisma().bookReview.findMany({ where: { bookId: id }, orderBy: { createdAt: 'desc' }, take: 100 }) });
}

export async function handleAdminBookVersions(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.publish');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  if (request.method === 'GET') {
    const files = await prisma().bookFile.findMany({ where: { bookId: id }, orderBy: { version: 'desc' } });
    return jsonOk({
      items: files.map((f) => ({
        id: f.id,
        version: f.version,
        status: f.status,
        pageCount: f.pageCount,
        sizeBytes: Number(f.sizeBytes),
        createdAt: f.createdAt,
        textStatus: f.textStatus,
      })),
    });
  }
  const input = await body(request);
  const version = Number(input['version'] ?? 0);
  if (!version) return jsonError('VALIDATION_ERROR', 'সংস্করণ নম্বর দিন।', 422);
  const file = await prisma().bookFile.findFirst({ where: { bookId: id, version } });
  if (!file) return jsonError('NOT_FOUND', 'এই সংস্করণটি পাওয়া যায়নি।', 404);
  if (file.status !== 'READY') return jsonError('BOOK_FILE_NOT_READY', 'ফাইলটি এখনো প্রস্তুত নয়।', 409);
  // P4: package first, then make it live. A missing package after a successful build blocks the switch.
  try {
    if (!file.packageKey || (file.textStatus === 'APPROVED' && !file.textPackageKey)) await buildPackagesForFile(file.id);
  } catch (error) {
    return uploadError(error);
  }
  const built = await prisma().bookFile.findUnique({ where: { id: file.id }, select: { packageKey: true } });
  if (!built?.packageKey) return jsonError('BOOK_PACKAGE_MISSING', 'বইয়ের প্যাকেজ তৈরি হয়নি; এই সংস্করণ ব্যবহার করা যায়নি।', 409);
  await prisma().book.update({ where: { id }, data: { currentFileId: file.id, pageCount: file.pageCount, updatedById: actor.id } });
  await logChange(id, actor.id, 'VERSION_SELECTED', { version });
  return jsonOk({ currentFileId: file.id });
}

export async function handleAdminBookProblemPages(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.view');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'id');
  const url = new URL(request.url);
  const file = await resolveBookFile(id, url.searchParams.get('fileId'));
  if (!file) return jsonError('NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।', 404);
  const rows = await prisma().bookPageText.findMany({ where: { fileId: file.id }, select: { pdfPage: true, text: true, source: true } });
  return jsonOk({
    fileId: file.id,
    emptyPages: rows.filter((r) => !r.text.trim()).map((r) => r.pdfPage),
    pages: rows.map((r) => ({ page: r.pdfPage, source: r.source, chars: r.text.length, printed: toBengaliDigits(r.pdfPage) })),
  });
}

// ---------------------------------------------------------------------------
// Subjects, authors and rights (W06, W07)
// ---------------------------------------------------------------------------

export async function handleAdminBookSubjects(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'subjectId');
  if (request.method === 'GET') {
    return jsonOk({
      items: await prisma().bookSubject.findMany({
        orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }],
        include: { _count: { select: { books: true } } },
      }),
    });
  }
  const input = await body(request);
  if (request.method === 'DELETE' && id) {
    const used = await prisma().bookSubjectLink.count({ where: { subjectId: id } });
    if (used) {
      await prisma().bookSubject.update({ where: { id }, data: { active: false } });
      return jsonOk({ deactivated: true, reason: 'বইয়ে ব্যবহৃত, তাই বন্ধ করা হলো' });
    }
    await prisma().bookSubject.delete({ where: { id } });
    return jsonOk({ deleted: true });
  }
  const data = {
    kind: input['kind'] === 'TOPIC' ? ('TOPIC' as const) : ('ANIMAL' as const),
    nameBn: str(input['nameBn'], 120) ?? 'নামহীন',
    nameEn: str(input['nameEn'], 120),
    pictureUrl: str(input['pictureUrl'], 500),
    sortOrder: Math.round(Number(input['sortOrder']) || 0),
    active: input['active'] === undefined ? true : Boolean(input['active']),
  };
  const slug = str(input['slug'], 120) ?? slugify(data.nameEn ?? data.nameBn, 'subject');
  if (id) {
    const updated = await prisma().bookSubject.update({ where: { id }, data: { ...data, slug } });
    await logChange(null, actor.id, 'SUBJECT_UPDATED', { id });
    return jsonOk(updated);
  }
  const created = await prisma().bookSubject.create({ data: { ...data, slug } });
  await logChange(null, actor.id, 'SUBJECT_CREATED', { id: created.id });
  return jsonOk(created, { status: 201 });
}

export async function handleAdminBookAuthors(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.manage');
  if (actor instanceof Response) return actor;
  const id = await param(ctx, 'authorId');
  if (request.method === 'GET') {
    const authors = await prisma().bookAuthor.findMany({
      orderBy: { nameBn: 'asc' },
      include: { books: { include: { book: { select: { id: true, titleBn: true } } } } },
    });
    const rights = await prisma().bookRights.findMany({ orderBy: { validTo: 'asc' } });
    const soon = rights.filter((r) => r.validTo && r.validTo.getTime() - Date.now() < 45 * 86400_000);
    return jsonOk({ items: authors, rights, rightsEndingSoon: soon });
  }
  const input = await body(request);
  const data = {
    nameBn: str(input['nameBn'], 180) ?? 'নামহীন',
    nameEn: str(input['nameEn'], 180),
    title: str(input['title'], 180),
    degree: str(input['degree'], 180),
    photoUrl: str(input['photoUrl'], 500),
    bio: str(input['bio'], 8000),
    doctorId: str(input['doctorId'], 60),
  };
  if (id) {
    const updated = await prisma().bookAuthor.update({ where: { id }, data });
    await logChange(null, actor.id, 'AUTHOR_UPDATED', { id });
    return jsonOk(updated);
  }
  const created = await prisma().bookAuthor.create({ data });
  await logChange(null, actor.id, 'AUTHOR_CREATED', { id: created.id });
  return jsonOk(created, { status: 201 });
}

export async function handleAdminBookRights(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.finance');
  if (actor instanceof Response) return actor;
  const bookId = await param(ctx, 'id');
  const input = await body(request);
  const ownerType = ['OWN_WORK', 'AUTHOR', 'PUBLISHER', 'PUBLIC_DOMAIN'].includes(String(input['ownerType'])) ? String(input['ownerType']) : 'OWN_WORK';
  const rights = await prisma().bookRights.create({
    data: {
      bookId,
      ownerType: ownerType as never,
      documentKey: str(input['documentKey'], 500),
      documentName: str(input['documentName'], 240),
      validFrom: input['validFrom'] ? new Date(String(input['validFrom'])) : null,
      validTo: input['validTo'] ? new Date(String(input['validTo'])) : null,
      allowedUses: str(input['allowedUses'], 200) ?? 'READ',
      authorSharePercent: num(input['authorSharePercent']) === null ? null : Math.round(Number(num(input['authorSharePercent']))),
      status: 'ACTIVE',
    },
  });
  await logChange(bookId, actor.id, 'RIGHTS_ADDED', { rightsId: rights.id, ownerType });
  await syncRightsBlocker(bookId, actor.id);
  return jsonOk(rights, { status: 201 });
}

export async function handleAdminBookRightsRemove(request: Request, ctx: Ctx): Promise<Response> {
  const actor = await actorFor(request, 'books.finance');
  if (actor instanceof Response) return actor;
  const bookId = await param(ctx, 'id');
  const rightsId = await param(ctx, 'rightsId');
  const rights = await prisma().bookRights.findFirst({ where: { id: rightsId, bookId } });
  if (!rights) return jsonError('NOT_FOUND', 'অনুমতির কাগজ পাওয়া যায়নি।', 404);
  if (rights.status !== 'ACTIVE') return jsonOk({ removed: false, status: rights.status });
  const updated = await prisma().bookRights.update({ where: { id: rightsId }, data: { status: 'DRAFT' } });
  await logChange(bookId, actor.id, 'RIGHTS_REMOVED', { rightsId });
  await syncRightsBlocker(bookId, actor.id);
  return jsonOk({ removed: true, rights: updated });
}

// ---------------------------------------------------------------------------
// Sales (W08) and settings (W09)
// ---------------------------------------------------------------------------

export async function handleAdminBookSales(request: Request): Promise<Response> {
  const actor = await actorFor(request, 'books.finance');
  if (actor instanceof Response) return actor;
  const settings = await readBookSettings();
  const [orders, totals, byAuthor] = await Promise.all([
    prisma().bookOrder.findMany({ orderBy: { placedAt: 'desc' }, take: 200 }),
    prisma().bookOrder.aggregate({ where: { status: 'PAID' }, _sum: { priceBdt: true }, _count: true }),
    prisma().bookRights.findMany({ where: { status: 'ACTIVE', authorSharePercent: { not: null } }, select: { bookId: true, authorSharePercent: true, ownerType: true, documentName: true } }),
  ]);
  const titles = new Map(
    (await prisma().book.findMany({ where: { id: { in: orders.map((o) => o.bookId) } }, select: { id: true, titleBn: true } })).map((b) => [b.id, b.titleBn]),
  );
  const paidOrders = await prisma().bookOrder.findMany({ where: { status: 'PAID' }, select: { bookId: true, priceBdt: true } });
  const revenueByBook = new Map<string, number>();
  for (const o of paidOrders) revenueByBook.set(o.bookId, (revenueByBook.get(o.bookId) ?? 0) + Number(o.priceBdt));
  return jsonOk({
    salesOpen: settings.salesOpen,
    orders: orders.map((o) => ({ ...o, priceBdt: Number(o.priceBdt), book: { titleBn: titles.get(o.bookId) ?? '' } })),
    total: { count: totals._count, amountBdt: numberOrNull(totals._sum.priceBdt) ?? 0 },
    authors: byAuthor.map((r) => ({
      bookId: r.bookId,
      ownerType: r.ownerType,
      sharePercent: r.authorSharePercent,
      amountBdt: Math.round(((revenueByBook.get(r.bookId) ?? 0) * (r.authorSharePercent ?? 0)) / 100),
      documentName: r.documentName,
    })),
  });
}

export async function handleAdminBookSettings(request: Request): Promise<Response> {
  const actor = await actorFor(request, 'books.finance');
  if (actor instanceof Response) return actor;
  if (request.method === 'GET') return jsonOk({ settings: await readBookSettings(), defaults: BOOK_SETTING_DEFAULTS });
  const input = await body(request);
  const keys: Array<[keyof typeof BOOK_SETTING_DEFAULTS, unknown]> = [
    ['salesOpen', input['salesOpen']],
    ['uploadMaxMb', input['uploadMaxMb']],
    ['devicesPerAccount', input['devicesPerAccount']],
    ['screenshotBlockPaid', input['screenshotBlockPaid']],
    ['buyerMarkOnPages', input['buyerMarkOnPages']],
    ['buyerMarkKind', input['buyerMarkKind']],
    ['doctorButton', input['doctorButton']],
    ['downloadsAllowed', input['downloadsAllowed']],
    ['paymentMethods', input['paymentMethods']],
  ];
  for (const [key, value] of keys) {
    if (value !== undefined) await writeBookSetting(key, value);
  }
  invalidateBookSettings();
  await logChange(null, actor.id, 'SETTINGS_UPDATED', Object.fromEntries(keys.filter(([, v]) => v !== undefined)));
  return jsonOk({ settings: await readBookSettings() });
}

export async function handleAdminBookSalesExport(request: Request): Promise<Response> {
  const actor = await actorFor(request, 'books.finance');
  if (actor instanceof Response) return actor;
  const orders = await prisma().bookOrder.findMany({ orderBy: { placedAt: 'desc' } });
  const titles = new Map(
    (await prisma().book.findMany({ where: { id: { in: orders.map((o) => o.bookId) } }, select: { id: true, titleBn: true } })).map((b) => [b.id, b.titleBn]),
  );
  const rows = [
    ['orderNo', 'book', 'status', 'method', 'amountBdt', 'placedAt'],
    ...orders.map((o) => [o.orderNo, titles.get(o.bookId) ?? '', o.status, o.method, Number(o.priceBdt).toFixed(2), o.placedAt.toISOString()]),
  ];
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  return new Response('\ufeff' + csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="books-sales-${randomUUID().slice(0, 8)}.csv"`,
    },
  });
}
