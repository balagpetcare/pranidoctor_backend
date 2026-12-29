/**
 * Imports the first বইঘর book: `design-handoff/boighor-2026-12-25/book/book_content.pdf`.
 *
 *   npx tsx scripts/books/import-first-book.ts                 # DRAFT, PAID, price not set
 *   npx tsx scripts/books/import-first-book.ts --publish-local-test
 *   npx tsx scripts/books/import-first-book.ts --undo
 *
 * It goes through the same upload code as the admin panel (books.upload.ts): 8 MB parts, `%PDF-`
 * check, sha256, page count, then preparation. `--publish-local-test` makes the 12-page file readable
 * as a free test book and **refuses any database that is not on this machine**.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { loadEnvironment } from '../../src/shared/config/load-env.js';

loadEnvironment();

import { loadConfig } from '../../src/shared/config/config.loader.js';
import { createPrismaClient } from '../../src/shared/database/prisma.js';
import { createLogger } from '../../src/shared/logger/logger.js';
import { getStorage, initializeStorage } from '../../src/modules/media/storage/index.js';
import { prisma } from '../../src/modules/books/books.shared.js';
import { beginBookUpload, finishBookUpload, putBookUploadPart } from '../../src/modules/books/books.upload.js';
import { prepareBookFile } from '../../src/modules/books/books.prepare.js';
import { approveText } from '../../src/modules/books/books.packages.js';

const BOOK_DIR = path.resolve(process.cwd(), '..', 'design-handoff', 'boighor-2026-12-25', 'book');
const SLUG = 'biral-palon-o-chikitsa';
const TITLE = 'বিড়াল পালন ও চিকিৎসা';
const SUBTITLE = 'বিড়াল পালন, ব্যবস্থাপনা এবং চিকিৎসার জন্য একটি পূর্ণাঙ্গ গাইডলাইন';
const ACTOR = 'import-first-book';

const flags = new Set(process.argv.slice(2));

function bootstrap(): AppConfigLike {
  const config = loadConfig();
  createLogger(config);
  initializeStorage(config);
  createPrismaClient({ config } as never);
  return config;
}

type AppConfigLike = ReturnType<typeof loadConfig>;

function assertLocalDatabase(config: AppConfigLike): void {
  const url = String((config as unknown as { database?: { url?: string } }).database?.url ?? '');
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = '';
  }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error(`--publish-local-test refuses a database that is not on this machine (host: ${host || 'unknown'}).`);
  }
}

async function putImage(key: string, file: string, contentType: string): Promise<string> {
  const body = await readFile(path.join(BOOK_DIR, file));
  await getStorage().putObject({ key, body, contentType });
  return key;
}

async function undo(): Promise<void> {
  bootstrap();
  const book = await prisma().book.findUnique({ where: { slug: SLUG }, select: { id: true } });
  if (!book) {
    console.log('nothing to undo: the first book is not in this database');
    return;
  }
  const files = await prisma().bookFile.findMany({ where: { bookId: book.id }, select: { id: true } });
  const fileIds = files.map((f) => f.id);
  await prisma().bookIssue.deleteMany({ where: { bookId: book.id } });
  await prisma().bookTocEntry.deleteMany({ where: { fileId: { in: fileIds } } });
  await prisma().bookPageText.deleteMany({ where: { fileId: { in: fileIds } } });
  await prisma().bookFile.deleteMany({ where: { bookId: book.id } });
  await prisma().bookRights.deleteMany({ where: { bookId: book.id } });
  await prisma().bookSubjectLink.deleteMany({ where: { bookId: book.id } });
  await prisma().bookAuthorLink.deleteMany({ where: { bookId: book.id } });
  await prisma().bookEntitlement.deleteMany({ where: { bookId: book.id } });
  await prisma().bookOrder.deleteMany({ where: { bookId: book.id } });
  await prisma().bookChangeLog.deleteMany({ where: { bookId: book.id } });
  await prisma().book.delete({ where: { id: book.id } });
  // Storage keys are left in place: staff deleting a book keeps its bytes for the audit trail.
  console.log(`removed the first book (${book.id}) from the database`);
}

async function main(): Promise<void> {
  const config = bootstrap();
  if (flags.has('--undo')) return undo();
  const publishLocalTest = flags.has('--publish-local-test');
  if (publishLocalTest) assertLocalDatabase(config);

  const subject = await prisma().bookSubject.upsert({
    where: { slug: 'cat' },
    create: { slug: 'cat', kind: 'ANIMAL', nameBn: 'বিড়াল', nameEn: 'Cat', sortOrder: 0 },
    update: {},
  });
  const found = await prisma().bookAuthor.findFirst({ where: { nameEn: 'Dr. Gobinda Bala' }, select: { id: true } });
  const author =
    found ??
    (await prisma().bookAuthor.create({
      data: {
        nameBn: 'ডা. গোবিন্দ বালা',
        nameEn: 'Dr. Gobinda Bala',
        title: 'পশু চিকিৎসক',
        degree: 'DVM (PSTU)',
        bio: 'ছবি ও পরিচিতি মালিকের অনুমোদনের অপেক্ষায় (to be confirmed by the owner)।',
      },
      select: { id: true },
    }));

  const bytes = await readFile(path.join(BOOK_DIR, 'book_content.pdf'));
  let book = await prisma().book.findUnique({ where: { slug: SLUG }, select: { id: true, currentFileId: true, coverKey: true } });
  if (book?.currentFileId) {
    // Re-running with --publish-local-test flips the draft it already imported; nothing else happens.
    if (!publishLocalTest) {
      console.log('the first book is already imported; use --undo first to import it again');
      return;
    }
    await publishAsLocalTest(book.id, book.currentFileId);
    return;
  }
  if (!book) {
    book = await prisma().book.create({
      data: {
        slug: SLUG,
        titleBn: TITLE,
        subtitle: SUBTITLE,
        description: 'বিড়াল পালন, ব্যবস্থাপনা এবং চিকিৎসার একটি পূর্ণাঙ্গ বাংলা গাইডলাইন।',
        language: 'bn',
        status: 'DRAFT',
        access: publishLocalTest ? 'FREE' : 'PAID',
        priceBdt: null,
        createdById: ACTOR,
        updatedById: ACTOR,
      },
      select: { id: true, currentFileId: true },
    });
  }

  const coverKey = await putImage(`books-public/covers/${book.id}.jpg`, 'cover-front.jpg', 'image/jpeg');
  const photoKey = await putImage(`books-public/authors/${author.id}.jpg`, 'author.jpg', 'image/jpeg');
  await prisma().book.update({
    where: { id: book.id },
    data: { coverKey, coverUrl: `/api/mobile/books/covers/${book.id}` },
  });
  await prisma().bookAuthor.update({ where: { id: author.id }, data: { photoUrl: photoKey } });
  await prisma().bookAuthorLink.upsert({
    where: { bookId_authorId: { bookId: book.id, authorId: author.id } },
    create: { bookId: book.id, authorId: author.id, sortOrder: 0 },
    update: {},
  });
  await prisma().bookSubjectLink.upsert({
    where: { bookId_subjectId: { bookId: book.id, subjectId: subject.id } },
    create: { bookId: book.id, subjectId: subject.id, sortOrder: 0 },
    update: {},
  });
  if (!(await prisma().bookRights.findFirst({ where: { bookId: book.id, ownerType: 'OWN_WORK' }, select: { id: true } }))) {
    await prisma().bookRights.create({
      data: {
        bookId: book.id,
        ownerType: 'OWN_WORK',
        documentName: 'নিজের লেখা (OWN_WORK) — মালিকের নিশ্চিতকরণ বাকি',
        allowedUses: 'READ',
        status: 'ACTIVE',
      },
    });
  }

  const started = await beginBookUpload({ bookId: book.id, fileName: 'book_content.pdf', sizeBytes: bytes.length, actorId: ACTOR });
  for (let part = 1; part <= started.parts; part += 1) {
    const from = (part - 1) * started.partSize;
    const piece = bytes.subarray(from, from + started.partSize);
    await putBookUploadPart({ fileId: started.fileId, partNumber: part, body: piece });
  }
  const finished = await finishBookUpload({ fileId: started.fileId, actorId: ACTOR, enqueue: false });
  console.log(`uploaded ${bytes.length} bytes: ${finished.pageCount} pages, sha256 ${finished.sha256.slice(0, 12)}…`);

  await prisma().book.update({ where: { id: book.id }, data: { currentFileId: finished.fileId, pageCount: finished.pageCount } });
  // No worker runs in a script: prepare here, with the same function the worker calls.
  const prepared = await prepareBookFile(finished.fileId, {});
  console.log(
    `prepared: ${prepared.pageCount} pages, ${prepared.textPages} with text, ${prepared.tocRows} contents rows, ` +
      `${prepared.issues.filter((i) => i.severity === 'BLOCKER').length} blockers, ${prepared.issues.length} issues in all`,
  );

  if (publishLocalTest) await publishAsLocalTest(book.id, finished.fileId);
}

async function publishAsLocalTest(bookId: string, fileId: string): Promise<void> {
  await approveText(fileId, ACTOR);
  await prisma().book.update({
    where: { id: bookId },
    data: { access: 'FREE', priceBdt: null, status: 'PUBLISHED', publishedAt: new Date(), isNew: true },
  });
  const first = await prisma().bookTocEntry.findMany({ where: { fileId }, take: 3, orderBy: { sortOrder: 'asc' } });
  for (const row of first) await prisma().bookTocEntry.update({ where: { id: row.id }, data: { isSample: true } });
  console.log('published as a FREE local test book: open it in the app from getAllBooks');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { disconnectPrisma } = await import('../../src/lib/prisma.js');
    await disconnectPrisma().catch(() => undefined);
  });
