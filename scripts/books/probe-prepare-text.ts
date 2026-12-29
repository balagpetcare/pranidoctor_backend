import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { loadEnvironment } from '../../src/shared/config/load-env.js';
loadEnvironment();
const { loadConfig } = await import('../../src/shared/config/config.loader.js');
const { createLogger } = await import('../../src/shared/logger/logger.js');
const { initializeStorage, getStorage } = await import('../../src/modules/media/storage/index.js');
const { createPrismaClient } = await import('../../src/shared/database/prisma.js');
const { prisma, slugify } = await import('../../src/modules/books/books.shared.js');
const { prepareBookFile } = await import('../../src/modules/books/books.prepare.js');

const config = loadConfig();
createLogger(config);
initializeStorage(config);
createPrismaClient({ config } as never);

const bytes = await readFile(path.resolve(process.cwd(), '..', 'design-handoff', 'boighor-2026-12-25', 'book', 'book_content.pdf'));
const slug = `probe-${slugify('text')}-${Date.now()}`;
const book = await prisma().book.create({ data: { slug, titleBn: 'probe', access: 'FREE', status: 'DRAFT' } });
const key = `books-private/${book.id}/v1/book_content.pdf`;
await getStorage().putObject({ key, body: bytes, contentType: 'application/pdf' });
const file = await prisma().bookFile.create({
  data: { bookId: book.id, version: 1, originalKey: key, sizeBytes: BigInt(bytes.length), sha256: '', status: 'UPLOADED', progress: 100, pageCount: 0 },
});
await prisma().book.update({ where: { id: book.id }, data: { currentFileId: file.id } });
const result = await prepareBookFile(file.id, {});
const texts = await prisma().bookPageText.findMany({ where: { fileId: file.id }, orderBy: { pdfPage: 'asc' } });
const toc = await prisma().bookTocEntry.findMany({ where: { fileId: file.id }, orderBy: { sortOrder: 'asc' } });
let out = `pages ${result.pageCount} textPages ${result.textPages} bijoy ${result.bijoyFonts.join(',')} toc ${toc.length}\n\n`;
for (const t of texts) out += `===== PAGE ${t.pdfPage} (${t.source})\n${t.text}\n\n`;
out += `===== TOC ROWS ${toc.length}\n`;
for (const r of toc) out += `${r.sortOrder} | ${r.chapterLabel ?? ''} | ${r.title} | printed ${r.printedPage} | parent ${r.parentId ?? '-'}\n`;
await writeFile(path.resolve(process.cwd(), 'probe-text-out.txt'), out, 'utf8');

const files = await prisma().bookFile.findMany({ where: { bookId: book.id }, select: { id: true } });
await prisma().bookIssue.deleteMany({ where: { bookId: book.id } });
await prisma().bookTocEntry.deleteMany({ where: { fileId: { in: files.map((f) => f.id) } } });
await prisma().bookPageText.deleteMany({ where: { fileId: { in: files.map((f) => f.id) } } });
await prisma().bookFile.deleteMany({ where: { bookId: book.id } });
await prisma().bookChangeLog.deleteMany({ where: { bookId: book.id } });
await prisma().book.delete({ where: { id: book.id } }).catch(() => undefined);
process.exit(0);
