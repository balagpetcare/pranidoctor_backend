/** Import handbook folders through book upload/preparation services.
 *
 *   npx tsx scripts/books/import-handbooks.ts --dry-run
 *   npx tsx scripts/books/import-handbooks.ts
 *
 * Local DB only. Books stay DRAFT. Re-running same PDF is a no-op; changed PDF creates version.
 */
import { createHash } from 'node:crypto';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';

import { loadEnvironment } from '../../src/shared/config/load-env.js';
loadEnvironment();

import { loadConfig } from '../../src/shared/config/config.loader.js';
import { createLogger } from '../../src/shared/logger/logger.js';
import { createPrismaClient, disconnectPrisma } from '../../src/shared/database/prisma.js';
import { getStorage, initializeStorage } from '../../src/modules/media/storage/index.js';
import { prisma } from '../../src/modules/books/books.shared.js';
import { beginBookUpload, finishBookUpload, putBookUploadPart } from '../../src/modules/books/books.upload.js';
import { prepareBookFile } from '../../src/modules/books/books.prepare.js';

const ROOT = path.resolve(process.cwd(), '..', 'book', 'handbooks');
const ACTOR = 'import-handbooks';
const DRY_RUN = process.argv.includes('--dry-run');
const BENGALI_DIGITS = '০১২৩৪৫৬৭৮৯';

type Handbook = {
  slug: string; title: string; subtitle?: string; description?: string; language?: string;
  author?: string; pages?: number; sample?: string; pdf?: string; cover?: string;
  chapters?: Array<{ number?: number; title: string; page: string }>;
};
type PageMap = { frontCount?: number; bodyStart?: number; pageOf?: Record<string, string> };

function number(value: string | number | undefined): number | null {
  if (value === undefined) return null;
  const text = String(value).replace(/[০-৯]/gu, (d) => String(BENGALI_DIGITS.indexOf(d)));
  const parsed = Number(text);
  return Number.isInteger(parsed) ? parsed : null;
}

function localOnly(): void {
  const url = String(process.env.DATABASE_URL ?? '');
  let host = '';
  try { host = new URL(url).hostname; } catch { /* reported below */ }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error(`Refusing non-local database: ${host || 'unknown'}`);
  }
}

async function json<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T;
}

async function loadHandbooks(): Promise<Array<{ dir: string; book: Handbook; map: PageMap }>> {
  const entries = await import('node:fs/promises').then((fs) => fs.readdir(ROOT, { withFileTypes: true }));
  const result: Array<{ dir: string; book: Handbook; map: PageMap }> = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
    const dir = path.join(ROOT, entry.name);
    try {
      const book = await json<Handbook>(path.join(dir, 'book.json'));
      const map = await json<PageMap>(path.join(dir, `${entry.name}.map.json`));
      if (!book.slug || !book.title || !book.pdf || !book.chapters?.length) continue;
      result.push({ dir, book, map });
    } catch { /* folder has no complete import manifest */ }
  }
  return result.sort((a, b) => a.book.slug.localeCompare(b.book.slug));
}

function tocRows(book: Handbook, map: PageMap): Array<Record<string, unknown>> {
  const bodyStart = map.bodyStart ?? ((map.frontCount ?? 0) + 1);
  return (book.chapters ?? []).map((chapter, index) => {
    const printedPage = number(chapter.page);
    const mapped = map.pageOf?.[`ch${String(chapter.number ?? index + 1).padStart(2, '0')}`];
    const mappedPrinted = number(mapped) ?? printedPage;
    return {
      parentId: null,
      sortOrder: index,
      chapterLabel: `অধ্যায় ${String(chapter.number ?? index + 1).replace(/[0-9]/g, (d) => BENGALI_DIGITS[Number(d)]!)}`,
      title: chapter.title,
      printedPage,
      pdfPage: mappedPrinted === null ? null : bodyStart + mappedPrinted - 1,
      isSample: book.sample === chapter.file,
      isEmergency: false,
    };
  });
}

async function sameFile(bookId: string, sha256: string): Promise<{ id: string; same: boolean } | null> {
  const files = await prisma().bookFile.findMany({ where: { bookId }, select: { id: true, sha256: true }, orderBy: { version: 'desc' } });
  const found = files.find((file) => file.sha256 === sha256);
  return found ? { id: found.id, same: true } : files[0] ? { id: files[0].id, same: false } : null;
}

async function ensureToc(fileId: string, rows: Array<Record<string, unknown>>): Promise<number> {
  const existing = await prisma().bookTocEntry.findMany({ where: { fileId }, orderBy: { sortOrder: 'asc' } });
  if (existing.length) return existing.length; // preserve staff edits
  for (const row of rows) await prisma().bookTocEntry.create({ data: { fileId, ...row } as never });
  return rows.length;
}

async function importOne(item: { dir: string; book: Handbook; map: PageMap }): Promise<string> {
  const { book, map, dir } = item;
  const pdf = await readFile(path.join(dir, book.pdf!));
  const sidecarPath = path.join(dir, 'pagetext.json');
  const pageText = await access(sidecarPath).then(() => json<{ pages: Record<string, string> }>(sidecarPath)).catch(() => undefined);
  const sha256 = createHash('sha256').update(pdf).digest('hex');
  const existingBook = await prisma().book.findUnique({ where: { slug: book.slug }, select: { id: true, currentFileId: true, coverKey: true } });
  if (DRY_RUN) {
    const fileState = existingBook ? await sameFile(existingBook.id, sha256) : null;
    return `${book.slug}: ${fileState?.same ? 'UNCHANGED' : existingBook ? 'NEW VERSION' : 'NEW'}, ${book.chapters!.length} TOC rows`;
  }

  const authorName = book.author ?? 'ডা. বালাজি';
  const author = await prisma().bookAuthor.findFirst({
    where: { OR: [{ nameBn: authorName }, { nameEn: 'Dr. Bala G' }, { nameEn: 'Dr. Gobinda Bala' }] },
    select: { id: true },
  }) ?? await prisma().bookAuthor.create({ data: { nameBn: authorName, nameEn: authorName }, select: { id: true } });
  const subject = await prisma().bookSubject.upsert({
    where: { slug: book.slug },
    create: { slug: book.slug, kind: 'ANIMAL', nameBn: book.title, nameEn: book.title, sortOrder: 0 },
    update: {}, select: { id: true },
  });
  let dbBook = existingBook;
  if (!dbBook) {
    const created = await prisma().book.create({
      data: { slug: book.slug, titleBn: book.title, subtitle: book.subtitle ?? null, description: book.description ?? null,
        language: book.language ?? 'bn', status: 'DRAFT', access: 'FREE', createdById: ACTOR, updatedById: ACTOR,
        authors: { create: { authorId: author.id, sortOrder: 0 } }, subjects: { create: { subjectId: subject.id, sortOrder: 0 } } },
      select: { id: true, currentFileId: true, coverKey: true },
    });
    dbBook = created;
  } else {
    await prisma().bookAuthorLink.upsert({ where: { bookId_authorId: { bookId: dbBook.id, authorId: author.id } }, create: { bookId: dbBook.id, authorId: author.id }, update: {} });
    await prisma().bookSubjectLink.upsert({ where: { bookId_subjectId: { bookId: dbBook.id, subjectId: subject.id } }, create: { bookId: dbBook.id, subjectId: subject.id }, update: {} });
  }
  if (book.cover && !dbBook.coverKey) {
    const cover = await readFile(path.join(dir, book.cover));
    const coverKey = `books-public/covers/${dbBook.id}.jpg`;
    await getStorage().putObject({ key: coverKey, body: cover, contentType: 'image/jpeg' });
    await prisma().book.update({ where: { id: dbBook.id }, data: { coverKey, coverUrl: `/api/mobile/books/covers/${dbBook.id}` } });
  }

  const found = await sameFile(dbBook.id, sha256);
  let fileId = found?.same ? (await prisma().bookFile.findFirst({ where: { bookId: dbBook.id, sha256 }, select: { id: true } }))!.id : null;
  if (!fileId) {
    const started = await beginBookUpload({ bookId: dbBook.id, fileName: path.basename(book.pdf!), sizeBytes: pdf.length, actorId: ACTOR });
    for (let part = 1; part <= started.parts; part += 1) {
      const from = (part - 1) * started.partSize;
      await putBookUploadPart({ fileId: started.fileId, partNumber: part, body: pdf.subarray(from, from + started.partSize) });
    }
    const finished = await finishBookUpload({ fileId: started.fileId, actorId: ACTOR, enqueue: false });
    fileId = finished.fileId;
    await prisma().book.update({ where: { id: dbBook.id }, data: { currentFileId: fileId, pageCount: finished.pageCount, status: 'DRAFT' } });
    await ensureToc(fileId, tocRows(book, map));
    await prepareBookFile(fileId, { pageText });
  }
  const count = await ensureToc(fileId, tocRows(book, map));
  await prisma().book.update({ where: { id: dbBook.id }, data: { status: 'DRAFT', currentFileId: fileId } });
  return `${book.slug}: ${found?.same ? 'UNCHANGED' : 'IMPORTED'}, ${count} TOC rows, DRAFT`;
}

async function main(): Promise<void> {
  localOnly();
  const config = loadConfig(); createLogger(config); initializeStorage(config); createPrismaClient({ config } as never);
  const items = await loadHandbooks();
  if (DRY_RUN) { for (const item of items) console.log(await importOne(item)); return; }
  for (const item of items) console.log(await importOne(item));
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }).finally(() => disconnectPrisma().catch(() => undefined));
