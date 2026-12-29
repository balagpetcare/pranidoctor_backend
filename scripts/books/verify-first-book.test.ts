/**
 * A6 verification against the real first book: `design-handoff/boighor-2026-12-25/book/book_content.pdf`.
 * Runs the whole preparation pipeline (upload → fonts → text → issues → contents → sample) against the
 * local database and the local MinIO. Off by default: `BOOKS_E2E=1 npx vitest run scripts/books`.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { beforeAll, afterAll, describe, expect, it } from 'vitest';

const e2e = process.env['BOOKS_E2E'] === '1';

describe.skipIf(process.env['BOOKS_CLEANUP'] !== '1')('cleanup e2e rows', () => {
  it('removes drafts made by this test', async () => {
    const { loadEnvironment } = await import('../../src/shared/config/load-env.js');
    loadEnvironment();
    const { loadConfig } = await import('../../src/shared/config/config.loader.js');
    const config = loadConfig();
    const { createPrismaClient } = await import('../../src/shared/database/prisma.js');
    createPrismaClient({ config } as never);
    const { prisma } = await import('../../src/modules/books/books.shared.js');
    const books = await prisma().book.findMany({ where: { slug: { startsWith: 'e2e-' } }, select: { id: true } });
    for (const b of books) {
      const files = await prisma().bookFile.findMany({ where: { bookId: b.id }, select: { id: true } });
      const fileIds = files.map((f) => f.id);
      await prisma().bookIssue.deleteMany({ where: { bookId: b.id } });
      await prisma().bookTocEntry.deleteMany({ where: { fileId: { in: fileIds } } });
      await prisma().bookPageText.deleteMany({ where: { fileId: { in: fileIds } } });
      await prisma().bookFile.deleteMany({ where: { bookId: b.id } });
      await prisma().bookChangeLog.deleteMany({ where: { bookId: b.id } });
      await prisma().book.delete({ where: { id: b.id } });
    }
    expect(books.length).toBeGreaterThanOrEqual(0);
  }, 120_000);
});

const BOOK_PDF = path.resolve(process.cwd(), '..', 'design-handoff', 'boighor-2026-12-25', 'book', 'book_content.pdf');

describe.skipIf(!e2e)('first book preparation (A6)', () => {
  let result: {
    pageCount: number;
    textPages: number;
    bijoyFonts: string[];
    tocRows: number;
    issues: Array<{ code: string; severity: string; message: string }>;
    unknown: string[];
    samplePageFrom: number | null;
    samplePageTo: number | null;
  };
  let toc: Array<{ chapterLabel: string | null; title: string; printedPage: number | null; pdfPage: number | null; parentId: string | null }>;
  let bookId = '';

  beforeAll(async () => {
    process.env['BOOKS_MASTER_KEY'] ??= Buffer.alloc(32, 7).toString('base64');
    const { loadEnvironment } = await import('../../src/shared/config/load-env.js');
    loadEnvironment();
    const { loadConfig } = await import('../../src/shared/config/config.loader.js');
    const { initializeStorage } = await import('../../src/modules/media/storage/index.js');
    const config = loadConfig();
    initializeStorage(config);
    const { createPrismaClient } = await import('../../src/shared/database/prisma.js');
    createPrismaClient({ config } as never);

    const { prisma, slugify } = await import('../../src/modules/books/books.shared.js');
    const { prepareBookFile } = await import('../../src/modules/books/books.prepare.js');
    const { getStorage } = await import('../../src/modules/media/storage/index.js');

    const bytes = await readFile(BOOK_PDF);
    const slug = `e2e-${slugify('বিড়াল পালন ও চিকিৎসা')}-${Date.now()}`;
    const book = await prisma().book.create({
      data: { slug, titleBn: 'বিড়াল পালন ও চিকিৎসা', access: 'FREE', status: 'DRAFT' },
    });
    bookId = book.id;
    const storage = getStorage();
    const key = `books-private/${book.id}/v1/book_content.pdf`;
    await storage.putObject({ key, body: bytes, contentType: 'application/pdf' });
    const file = await prisma().bookFile.create({
      data: {
        bookId: book.id,
        version: 1,
        originalKey: key,
        sizeBytes: BigInt(bytes.length),
        sha256: '',
        status: 'UPLOADED',
        progress: 100,
        pageCount: 0,
      },
    });
    await prisma().book.update({ where: { id: book.id }, data: { currentFileId: file.id } });
    result = await prepareBookFile(file.id, {});
    toc = await prisma().bookTocEntry.findMany({
      where: { fileId: file.id },
      orderBy: [{ sortOrder: 'asc' }],
      select: { chapterLabel: true, title: true, printedPage: true, pdfPage: true, parentId: true },
    });
  }, 300_000);

  afterAll(async () => {
    if (!bookId) return;
    const { prisma } = await import('../../src/modules/books/books.shared.js');
    const files = await prisma().bookFile.findMany({ where: { bookId }, select: { id: true } });
    await prisma().bookIssue.deleteMany({ where: { bookId } });
    await prisma().bookTocEntry.deleteMany({ where: { fileId: { in: files.map((f) => f.id) } } });
    await prisma().bookPageText.deleteMany({ where: { fileId: { in: files.map((f) => f.id) } } });
    await prisma().bookFile.deleteMany({ where: { bookId } });
    await prisma().bookChangeLog.deleteMany({ where: { bookId } });
    await prisma().book.delete({ where: { id: bookId } }).catch(() => undefined);
  });

  it('reads exactly 12 pages', () => {
    expect(result.pageCount).toBe(12);
  });

  it('makes 30 chapter rows numbered 1..25, 25 again, 26..29', () => {
    const rows = toc.filter((r) => /অধ্যায়/.test(r.chapterLabel ?? ''));
    expect(rows.length).toBe(30);
    const numbers = rows.map((r) => Number((/([০-৯0-9]+)/.exec(r.chapterLabel ?? '')?.[1] ?? '0').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))));
    const expected = [...Array.from({ length: 25 }, (_, i) => i + 1), 25, ...Array.from({ length: 4 }, (_, i) => i + 26)];
    expect(numbers).toEqual(expected);
  });

  it('keeps the printed page 135 on the second chapter 25, right after page 233', () => {
    const matches = toc.filter((r) => /অধ্যায়/.test(r.chapterLabel ?? '') && /২৫|25/.test(r.chapterLabel ?? ''));
    const second25 = matches[1];
    expect(second25).toBeTruthy();
    expect(second25!.printedPage).toBe(135);
    const flat = toc.indexOf(second25!);
    expect(toc[flat - 1]?.printedPage).toBe(233);
    expect(toc[flat + 1]?.printedPage).toBe(137);
  });

  it('stops the book at the page count: contents reaching page 304 is a blocker', () => {
    const blockers = result.issues.filter((i) => i.severity === 'BLOCKER');
    expect(blockers.map((b) => b.code)).toContain('TOC_BEYOND_PAGES');
    expect(Math.max(...toc.map((r) => r.printedPage ?? 0))).toBe(304);
  });

  it('finds the Bijoy font and lists unreadable pages, not silently', () => {
    expect(result.bijoyFonts.length).toBeGreaterThan(0);
    expect(Array.isArray(result.unknown)).toBe(true);
  });

  it('records the issues in the database', async () => {
    const { prisma } = await import('../../src/modules/books/books.shared.js');
    const rows = await prisma().bookIssue.findMany({ where: { bookId } });
    expect(rows.length).toBe(result.issues.length);
  });
});
