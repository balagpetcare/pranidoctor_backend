/**
 * Packages (A7): one encrypted package for the PDF and one for the approved text. Built after staff
 * approval; the content key is stored wrapped, the package key in the private `books-private/` prefix.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { sealPackage, wrapContentKey, unwrapContentKey, generateContentKey, type PackageManifest } from './books.crypto.js';
import { BooksError, prisma } from './books.shared.js';
import { getStorage } from '../media/storage/index.js';
import { isMultipartCapable } from '../media/storage/interfaces/multipart-storage.interface.js';

export interface BuiltPackages { packageKey: string; packageSize: number; packageSha256: string; textPackageKey: string | null }

async function sealToStorage(input: {
  plain: NodeJS.ReadableStream;
  plainSize: number;
  key: string;
  contentKey: Buffer;
  fileId: string;
  fileVersion: number;
  kind: 'PDF' | 'TEXT';
}): Promise<{ manifest: PackageManifest; sha256: string; size: number }> {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'সংরক্ষণ ব্যবস্থা চালু নেই।');
  const tmp = join(tmpdir(), `books-package-${input.fileId}-${input.kind}-${Date.now()}.bin`);
  const sealed = sealPackage({
    fileId: input.fileId,
    fileVersion: input.fileVersion,
    kind: input.kind,
    plainSize: input.plainSize,
    contentKey: input.contentKey,
  });
  try {
    await pipeline(input.plain, sealed.stream, createWriteStream(tmp));
    const { manifest, sha256 } = await sealed.done;
    const size = (await stat(tmp)).size;
    await storage.putObjectStream({
      key: input.key,
      body: createReadStream(tmp),
      contentType: 'application/octet-stream',
      contentLength: size,
      cacheControl: 'private, max-age=0',
    });
    return { manifest, sha256, size };
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
}

/** Builds the PDF package, and the text package when the staff approved the text. */
export async function buildPackagesForFile(fileId: string): Promise<BuiltPackages> {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'সংরক্ষণ ব্যবস্থা চালু নেই।');
  const file = await prisma().bookFile.findUnique({ where: { id: fileId }, include: { book: true } });
  if (!file) throw new BooksError(404, 'BOOK_FILE_NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।');
  if (file.status !== 'READY') throw new BooksError(409, 'BOOK_FILE_NOT_READY', 'ফাইলটি এখনো প্রস্তুত নয়।');

  const head = await storage.headObject(file.originalKey);
  if (!head) throw new BooksError(404, 'BOOK_ORIGINAL_MISSING', 'আপলোড করা PDF পাওয়া যায়নি।');

  const contentKey = file.keyWrapped ? unwrapContentKey(file.keyWrapped) : generateContentKey();
  const pdf = await sealToStorage({
    plain: await storage.getObjectStream(file.originalKey),
    plainSize: head.sizeBytes,
    key: `books-private/${file.bookId}/v${file.version}/book.bgp`,
    contentKey,
    fileId: file.id,
    fileVersion: file.version,
    kind: 'PDF',
  });

  let textPackageKey: string | null = null;
  let textManifest: PackageManifest | null = null;
  if (file.textStatus === 'APPROVED') {
    const pages = await prisma().bookPageText.findMany({ where: { fileId }, orderBy: { pdfPage: 'asc' } });
    const text = JSON.stringify({ format: 1, pages: pages.map((p) => ({ page: p.pdfPage, text: p.text })) });
    const plain = Buffer.from(text, 'utf8');
    const textHash = createHash('sha256').update(plain).digest('hex');
    const sealed = sealToStorage({
      plain: Readable.from([plain]),
      plainSize: plain.length,
      key: `books-private/${file.bookId}/v${file.version}/text.bgp`,
      contentKey,
      fileId: file.id,
      fileVersion: file.version,
      kind: 'TEXT',
    });
    const result = await sealed;
    if (result.manifest.plainSha256 !== textHash) throw new BooksError(500, 'BOOK_TEXT_HASH', 'লেখার হ্যাশ মেলেনি।');
    textPackageKey = `books-private/${file.bookId}/v${file.version}/text.bgp`;
    textManifest = result.manifest;
  }

  await prisma().bookFile.update({
    where: { id: fileId },
    data: {
      keyWrapped: wrapContentKey(contentKey),
      packageKey: `books-private/${file.bookId}/v${file.version}/book.bgp`,
      packageSize: BigInt(pdf.size),
      packageSha256: pdf.sha256,
      textPackageKey,
      manifestJson: { pdf: pdf.manifest, text: textManifest } as never,
    },
  });
  return { packageKey: `books-private/${file.bookId}/v${file.version}/book.bgp`, packageSize: pdf.size, packageSha256: pdf.sha256, textPackageKey };
}

/** Staff must approve the text before the reader gets easy reading and search (B3). */
export async function approveText(fileId: string, actorId: string): Promise<void> {
  const file = await prisma().bookFile.findUnique({ where: { id: fileId }, select: { bookId: true } });
  if (!file) throw new BooksError(404, 'BOOK_FILE_NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।');
  await prisma().bookFile.update({ where: { id: fileId }, data: { textStatus: 'APPROVED', approvedTextAt: new Date() } });
  await prisma().bookChangeLog.create({ data: { bookId: file.bookId, actorId, action: 'TEXT_APPROVED', detail: { fileId } } });
  await buildPackagesForFile(fileId);
}
