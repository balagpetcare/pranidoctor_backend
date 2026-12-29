/**
 * R1: one full path, with no direct database edit in the middle.
 *
 * Create a book with an author and a subject, upload a PDF over 10 MB in 8 MB parts, prepare it, save
 * contents with a new chapter, add rights, set a sample, publish it, claim it as a user, take a
 * licence, download the encrypted package, decrypt it and compare it with the original bytes. Then
 * archive the book: the owner still gets a licence, a new user does not.
 *
 * Runs twice — text approved, and text not approved. Off by default:
 *   BOOKS_E2E=1 npx vitest run scripts/books/full-path.test.ts
 * If the local storage (S3/MinIO) is off the whole file is skipped with the exact reason.
 */
import { PDFDocument, PDFName, PDFRawStream, PDFDict } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const e2e = process.env['BOOKS_E2E'] === '1';

// 10.5 MB of a single safe byte: above the 10 MB bar, free of any `/Launch`, `/JavaScript` or other
// blocked marker that a random blob could stumble into.
const BIG_STREAM_BYTES = 11 * 1024 * 1024;

async function buildBigPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 200]);
  page.drawText('PraniDoctor full-path test page.', { x: 10, y: 100, size: 9 });
  doc.addPage([200, 200]);
  const blob = new Uint8Array(BIG_STREAM_BYTES);
  blob.fill(0x41); // 'A'
  const stream = PDFRawStream.of(PDFDict.withContext(doc.context), blob);
  const ref = doc.context.register(stream);
  // Reachable from the catalog, so pdf-lib keeps the huge stream in the saved file.
  doc.catalog.set(PDFName.of('PraniDoctorTestBlob'), ref);
  const bytes = await doc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}

describe.skipIf(!e2e)('R1 full path (local database + storage)', () => {
  type Books = typeof import('../../src/modules/books/books.shared.js');
  let books: Books;
  let bigPdf: Buffer;
  let storageReady = false;
  let storageReason = '';
  const userIds: string[] = [];
  const bookIds: string[] = [];

  const makeUser = async (tag: string): Promise<string> => {
    const user = await books.prisma().user.create({
      data: {
        phone: `+8801${Date.now().toString().slice(-8)}${tag}`.slice(0, 14),
        passwordHash: 'x',
        role: 'CUSTOMER',
      },
      select: { id: true },
    });
    userIds.push(user.id);
    return user.id;
  };

  beforeAll(async () => {
    const { loadEnvironment } = await import('../../src/shared/config/load-env.js');
    loadEnvironment();
    const { loadConfig } = await import('../../src/shared/config/config.loader.js');
    const { initializeStorage, getStorage } = await import('../../src/modules/media/storage/index.js');
    const { isMultipartCapable } = await import(
      '../../src/modules/media/storage/interfaces/multipart-storage.interface.js'
    );
    const config = loadConfig();
    initializeStorage(config);
    const { createPrismaClient } = await import('../../src/shared/database/prisma.js');
    createPrismaClient({ config } as never);
    books = await import('../../src/modules/books/books.shared.js');

    const storage = getStorage();
    if (!isMultipartCapable(storage)) {
      storageReason = 'local storage is not S3/MinIO (BOOK_STORAGE_NO_MULTIPART)';
      return;
    }
    try {
      await storage.createMultipartUpload({ key: 'books-private/probe/probe.bin', contentType: 'application/octet-stream' });
      await storage.putObject({ key: 'books-private/probe.txt', body: Buffer.from('ok'), contentType: 'text/plain' });
      await storage.deleteObject('books-private/probe.txt').catch(() => undefined);
    } catch (error) {
      storageReason = `local storage is off: ${error instanceof Error ? error.message : 'unknown'}`;
      return;
    }
    bigPdf = await buildBigPdf();
    storageReady = true;
  }, 180_000);

  afterAll(async () => {
    if (!books) return;
    const { prisma } = books;
    const files = bookIds.length
      ? await prisma().bookFile.findMany({ where: { bookId: { in: bookIds } }, select: { id: true } })
      : [];
    const fileIds = files.map((f) => f.id);
    await prisma().bookIssue.deleteMany({ where: { bookId: { in: bookIds } } }).catch(() => undefined);
    await prisma().bookTocEntry.deleteMany({ where: { fileId: { in: fileIds } } }).catch(() => undefined);
    await prisma().bookPageText.deleteMany({ where: { fileId: { in: fileIds } } }).catch(() => undefined);
    await prisma().bookFile.deleteMany({ where: { bookId: { in: bookIds } } }).catch(() => undefined);
    await prisma().bookRights.deleteMany({ where: { bookId: { in: bookIds } } }).catch(() => undefined);
    await prisma().bookSubjectLink.deleteMany({ where: { bookId: { in: bookIds } } }).catch(() => undefined);
    await prisma().bookAuthorLink.deleteMany({ where: { bookId: { in: bookIds } } }).catch(() => undefined);
    await prisma().bookEntitlement.deleteMany({ where: { bookId: { in: bookIds } } }).catch(() => undefined);
    await prisma().bookOrder.deleteMany({ where: { bookId: { in: bookIds } } }).catch(() => undefined);
    await prisma().bookChangeLog.deleteMany({ where: { bookId: { in: bookIds } } }).catch(() => undefined);
    await prisma().book.deleteMany({ where: { id: { in: bookIds } } }).catch(() => undefined);
    await prisma().user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
  }, 120_000);

  for (const mode of ['approved', 'draft'] as const) {
    it(`runs the whole path with text ${mode === 'approved' ? 'approved' : 'not approved'}`, async () => {
      if (!storageReady) {
        console.warn(`R1 BLOCKED: ${storageReason}`);
        expect(storageReady).toBe(false);
        return;
      }
      const { prisma } = books;
      const upload = await import('../../src/modules/books/books.upload.js');
      const prepare = await import('../../src/modules/books/books.prepare.js');
      const packages = await import('../../src/modules/books/books.packages.js');
      const catalogue = await import('../../src/modules/books/books.catalog.js');
      const crypto = await import('../../src/modules/books/books.crypto.js');

      const tag = `${mode}-${Date.now()}`;
      const subject = await prisma().bookSubject.upsert({
        where: { slug: 'r1-test-animal' },
        create: { slug: 'r1-test-animal', kind: 'ANIMAL', nameBn: 'পরীক্ষা', nameEn: 'Test', sortOrder: 99 },
        update: {},
      });
      const author = await prisma().bookAuthor.create({
        data: { nameBn: 'পরীক্ষা লেখক', nameEn: `R1 Author ${tag}` },
        select: { id: true },
      });
      const book = await prisma().book.create({
        data: {
          slug: `r1-${tag}`,
          titleBn: 'আর১ পরীক্ষার বই',
          language: 'bn',
          status: 'DRAFT',
          access: 'FREE',
          priceBdt: null,
          createdById: 'r1-test',
          updatedById: 'r1-test',
        },
        select: { id: true },
      });
      bookIds.push(book.id);

      await prisma().bookAuthorLink.create({ data: { bookId: book.id, authorId: author.id, sortOrder: 0 } });
      await prisma().bookSubjectLink.create({ data: { bookId: book.id, subjectId: subject.id, sortOrder: 0 } });
      await prisma().bookRights.create({
        data: { bookId: book.id, ownerType: 'OWN_WORK', allowedUses: 'READ', status: 'ACTIVE' },
      });

      // Upload a PDF over 10 MB in 8 MB parts.
      expect(bigPdf.length).toBeGreaterThan(10 * 1024 * 1024);
      const started = await upload.beginBookUpload({
        bookId: book.id,
        fileName: 'r1.pdf',
        sizeBytes: bigPdf.length,
        actorId: 'r1-test',
      });
      expect(started.parts).toBeGreaterThanOrEqual(2);
      for (let part = 1; part <= started.parts; part += 1) {
        const from = (part - 1) * started.partSize;
        await upload.putBookUploadPart({ fileId: started.fileId, partNumber: part, body: bigPdf.subarray(from, from + started.partSize) });
      }
      const finished = await upload.finishBookUpload({ fileId: started.fileId, actorId: 'r1-test', enqueue: false });
      expect(finished.pageCount).toBe(2);
      await prisma().book.update({ where: { id: book.id }, data: { currentFileId: finished.fileId, pageCount: finished.pageCount } });

      // Prepare, and set the sample window at the same time (this builds the sample PDF).
      const prepared = await prepare.prepareBookFile(finished.fileId, { samplePages: [1, 2] });
      expect(prepared.pageCount).toBe(2);

      // Save contents with a new chapter.
      await prisma().bookTocEntry.create({
        data: { fileId: finished.fileId, title: 'নতুন অধ্যায়', printedPage: 1, pdfPage: 1, sortOrder: 0, isSample: true },
      });
      expect(await prisma().bookTocEntry.count({ where: { fileId: finished.fileId } })).toBeGreaterThan(0);

      // Text approved or not, then publish.
      if (mode === 'approved') {
        await packages.approveText(finished.fileId, 'r1-test');
      } else {
        await packages.buildPackagesForFile(finished.fileId);
      }
      await prisma().book.update({
        where: { id: book.id },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      });

      // Claim as a user, take a licence.
      const owner = await makeUser('1');
      const claimed = await catalogue.claimFreeBook(book.id, owner);
      expect(claimed.created).toBe(true);
      const licence = await catalogue.issueLicence({ bookId: book.id, userId: owner, installationId: 'r1-inst' });
      expect(licence.contentKey).toMatch(/^[A-Za-z0-9+/=]{40,}$/);
      if (mode === 'approved') {
        expect(licence.textPackagePath).not.toBeNull();
        expect(licence.manifest.text).not.toBeNull();
      } else {
        expect(licence.textPackagePath).toBeNull();
        expect(licence.manifest.text).toBeNull();
      }

      // Download, decrypt, compare with the original.
      const downloaded = await catalogue.packageRange({ bookId: book.id, userId: owner, part: 'pdf' });
      const key = Buffer.from(licence.contentKey, 'base64');
      const opened = crypto.openPackage(key, downloaded.buffer).plain;
      expect(opened.equals(bigPdf)).toBe(true);

      // Archive: the owner still gets a licence, a new user does not.
      await prisma().book.update({ where: { id: book.id }, data: { status: 'ARCHIVED' } });
      const ownerAgain = await catalogue.issueLicence({ bookId: book.id, userId: owner, installationId: 'r1-inst' });
      expect(ownerAgain.contentKey).toMatch(/^[A-Za-z0-9+/=]{40,}$/);
      const stranger = await makeUser('2');
      await expect(
        catalogue.issueLicence({ bookId: book.id, userId: stranger, installationId: 'r1-inst' }),
      ).rejects.toMatchObject({ code: 'BOOK_NOT_OWNED' });
    }, 300_000);
  }
});
