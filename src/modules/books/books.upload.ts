/**
 * The one upload path for a book PDF (A4). The admin API and `scripts/books/import-first-book.ts`
 * both call these functions, so an import cannot take a shortcut an upload would not take: 8 MB
 * parts, `%PDF-` check, whole-object sha256, page count, then the preparation job.
 */
import { createHash } from 'node:crypto';

import { enqueueBookPreparation } from './books.jobs.js';
import { readBookSettings } from './books.settings.js';
import { BooksError, prisma } from './books.shared.js';
import { getStorage } from '../media/storage/index.js';
import { isMultipartCapable } from '../media/storage/interfaces/multipart-storage.interface.js';

export const PART_SIZE = 8 * 1024 * 1024;
export const UPLOAD_STALE_MS = 24 * 60 * 60 * 1000;

function multipartStorage() {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) {
    throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'সংরক্ষণ ব্যবস্থা (S3/MinIO) চালু নেই; বড় ফাইল আপলোড করা যাবে না।');
  }
  return storage;
}

async function logChange(bookId: string | null, actorId: string | null, action: string, detail?: unknown): Promise<void> {
  await prisma().bookChangeLog.create({ data: { bookId, actorId, action, detail: (detail ?? null) as never } });
}

export async function beginBookUpload(input: {
  bookId: string;
  fileName: string;
  sizeBytes: number;
  actorId: string;
}): Promise<{ fileId: string; version: number; uploadId: string; partSize: number; parts: number }> {
  const storage = multipartStorage();
  const book = await prisma().book.findUnique({ where: { id: input.bookId }, select: { id: true } });
  if (!book) throw new BooksError(404, 'NOT_FOUND', 'বইটি পাওয়া যায়নি।');
  const settings = await readBookSettings();
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new BooksError(422, 'VALIDATION_ERROR', 'ফাইলের আকার জানানো হয়নি।');
  }
  if (input.sizeBytes > settings.uploadMaxMb * 1024 * 1024) {
    throw new BooksError(413, 'BOOK_FILE_TOO_LARGE', `ফাইল সর্বোচ্চ ${settings.uploadMaxMb} MB হতে পারে।`);
  }
  const last = await prisma().bookFile.findFirst({
    where: { bookId: input.bookId },
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  const version = (last?.version ?? 0) + 1;
  const originalKey = `books-private/${input.bookId}/v${version}/${input.fileName.replace(/[^\w.-]+/g, '_')}`;
  const upload = await storage.createMultipartUpload({
    key: originalKey,
    contentType: 'application/pdf',
    metadata: { bookId: input.bookId, version: String(version) },
  });
  const file = await prisma().bookFile.create({
    data: {
      bookId: input.bookId,
      version,
      originalKey,
      sizeBytes: BigInt(input.sizeBytes),
      sha256: '',
      status: 'UPLOADING',
      progress: 0,
      uploadedById: input.actorId,
    },
  });
  // Keep the upload id where the next parts can find it, in the row's own manifest column.
  await prisma().bookFile.update({
    where: { id: file.id },
    data: { manifestJson: { uploadId: upload.uploadId, partSize: PART_SIZE, sizeBytes: input.sizeBytes } as never },
  });
  await logChange(input.bookId, input.actorId, 'UPLOAD_STARTED', { fileId: file.id, version, sizeBytes: input.sizeBytes });
  return {
    fileId: file.id,
    version,
    uploadId: upload.uploadId,
    partSize: PART_SIZE,
    parts: Math.ceil(input.sizeBytes / PART_SIZE),
  };
}

export async function putBookUploadPart(input: {
  fileId: string;
  partNumber: number;
  body: Buffer;
}): Promise<{ partNumber: number; etag: string; progress: number; receivedParts: number[] }> {
  const storage = multipartStorage();
  if (!Number.isInteger(input.partNumber) || input.partNumber < 1 || input.partNumber > 10000) {
    throw new BooksError(422, 'VALIDATION_ERROR', 'অংশের নম্বর সঠিক নয়।');
  }
  const file = await prisma().bookFile.findUnique({ where: { id: input.fileId } });
  if (!file || file.status !== 'UPLOADING') throw new BooksError(409, 'BOOK_UPLOAD_NOT_ACTIVE', 'এই আপলোডটি চালু নেই।');
  const meta = (file.manifestJson ?? {}) as { uploadId?: string; partSize?: number; sizeBytes?: number };
  if (!meta.uploadId) throw new BooksError(409, 'BOOK_UPLOAD_NOT_ACTIVE', 'এই আপলোডটি চালু নেই।');
  if (!input.body.length) throw new BooksError(422, 'VALIDATION_ERROR', 'খালি অংশ।');
  if (input.body.length > (meta.partSize ?? PART_SIZE)) {
    throw new BooksError(413, 'VALIDATION_ERROR', 'অংশটি অনুমোদিত আকারের চেয়ে বড়।');
  }
  const stored = await storage.uploadPart({ key: file.originalKey, uploadId: meta.uploadId, partNumber: input.partNumber, body: input.body });
  const received = await storage.listParts({ key: file.originalKey, uploadId: meta.uploadId });
  const sent = received.reduce((n, p) => n + p.sizeBytes, 0);
  const progress = Math.min(99, Math.round((sent / Math.max(1, Number(meta.sizeBytes ?? file.sizeBytes))) * 100));
  await prisma().bookFile.update({ where: { id: input.fileId }, data: { progress } });
  return { partNumber: stored.partNumber, etag: stored.etag, progress, receivedParts: received.map((p) => p.partNumber) };
}

export async function finishBookUpload(input: {
  fileId: string;
  actorId: string;
  /** A script with no worker prepares inline and passes `false`; the API leaves it queued. */
  enqueue?: boolean;
}): Promise<{ fileId: string; pageCount: number; sha256: string }> {
  const storage = multipartStorage();
  const file = await prisma().bookFile.findUnique({ where: { id: input.fileId } });
  if (!file || file.status !== 'UPLOADING') throw new BooksError(409, 'BOOK_UPLOAD_NOT_ACTIVE', 'এই আপলোডটি চালু নেই।');
  const meta = (file.manifestJson ?? {}) as { uploadId?: string; sizeBytes?: number };
  if (!meta.uploadId) throw new BooksError(409, 'BOOK_UPLOAD_NOT_ACTIVE', 'এই আপলোডটি চালু নেই।');
  const parts = await storage.listParts({ key: file.originalKey, uploadId: meta.uploadId });
  if (!parts.length) throw new BooksError(409, 'BOOK_UPLOAD_EMPTY', 'কোনো অংশ পাওয়া যায়নি।');
  const expected = Math.ceil(Number(meta.sizeBytes ?? file.sizeBytes) / PART_SIZE);
  if (parts.length < expected) {
    const have = new Set(parts.map((p) => p.partNumber));
    const missing = Array.from({ length: expected }, (_, i) => i + 1).filter((n) => !have.has(n));
    throw new BooksError(409, 'BOOK_UPLOAD_INCOMPLETE', 'কিছু অংশ এখনো আসেনি।', { missing });
  }
  await storage.completeMultipartUpload({
    key: file.originalKey,
    uploadId: meta.uploadId,
    parts: parts.sort((a, b) => a.partNumber - b.partNumber).map((p) => ({ partNumber: p.partNumber, etag: p.etag })),
  });

  const head = await storage.headObject(file.originalKey);
  if (!head) throw new BooksError(500, 'BOOK_UPLOAD_MISSING', 'আপলোড করা ফাইল পাওয়া যায়নি।');
  const first = await storage.getObjectRange(file.originalKey, 0, 4);
  if (first.toString('latin1') !== '%PDF-') {
    await storage.deleteObject(file.originalKey).catch(() => undefined);
    throw new BooksError(422, 'BOOK_NOT_PDF', 'ফাইলটি PDF নয়।');
  }
  // One streamed pass over the whole object: builds the sha256, refuses embedded files, scripts and
  // launch actions (A4), and keeps the bytes so pdf.js can open the *complete* file. A 64-byte overlap
  // catches a marker cut by a chunk. Bytes are bounded by `uploadMaxMb`, checked just below.
  const settings = await readBookSettings();
  if (head.sizeBytes > settings.uploadMaxMb * 1024 * 1024) {
    await storage.deleteObject(file.originalKey).catch(() => undefined);
    throw new BooksError(413, 'BOOK_FILE_TOO_LARGE', `ফাইল সর্বোচ্চ ${settings.uploadMaxMb} MB হতে পারে।`);
  }
  const BLOCKED = ['/JavaScript', '/Launch', '/EmbeddedFile', '/RichMedia'];
  const found = new Set<string>();
  const hash = createHash('sha256');
  let tail = Buffer.alloc(0);
  const chunks: Buffer[] = [];
  for await (const chunk of await storage.getObjectStream(file.originalKey)) {
    const bytesChunk = Buffer.from(chunk as Buffer);
    chunks.push(bytesChunk);
    hash.update(bytesChunk);
    const window = Buffer.concat([tail, bytesChunk]).toString('latin1');
    for (const marker of BLOCKED) if (window.includes(marker)) found.add(marker);
    tail = bytesChunk.subarray(Math.max(0, bytesChunk.length - 64));
  }
  const sha256 = hash.digest('hex');
  if (found.size) {
    await storage.deleteObject(file.originalKey).catch(() => undefined);
    throw new BooksError(422, 'BOOK_HAS_SCRIPTS', 'PDF-এ স্ক্রিপ্ট বা সংযুক্ত ফাইল আছে; নিরাপদ করতে সেগুলো সরিয়ে আবার আপলোড করুন।', {
      found: [...found],
    });
  }
  let pageCount = 0;
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(Buffer.concat(chunks)) });
    const doc = await task.promise;
    pageCount = doc.numPages;
    await task.destroy();
  } catch (err) {
    await storage.deleteObject(file.originalKey).catch(() => undefined);
    const name = (err as { name?: string } | null)?.name;
    if (name === 'PasswordException') {
      throw new BooksError(422, 'BOOK_PDF_PASSWORD', 'PDF-এ পাসওয়ার্ড দেওয়া আছে; পাসওয়ার্ড ছাড়া আপলোড করুন।');
    }
    throw new BooksError(422, 'BOOK_PDF_DAMAGED', 'PDF ফাইলটি ক্ষতিগ্রস্ত বা পড়া যায়নি।');
  }
  if (pageCount <= 0) {
    await storage.deleteObject(file.originalKey).catch(() => undefined);
    throw new BooksError(422, 'BOOK_PDF_NO_PAGES', 'PDF-এ কোনো পাতা নেই।');
  }
  await prisma().bookFile.update({
    where: { id: input.fileId },
    data: { status: 'UPLOADED', progress: 100, sizeBytes: BigInt(head.sizeBytes), sha256, pageCount, manifestJson: {} as never },
  });
  await logChange(file.bookId, input.actorId, 'UPLOAD_COMPLETED', { fileId: input.fileId, sizeBytes: head.sizeBytes, pageCount });
  if (input.enqueue !== false) await enqueueBookPreparation({ fileId: input.fileId });
  return { fileId: input.fileId, pageCount, sha256 };
}

export async function cancelBookUpload(input: { fileId: string; actorId: string }): Promise<{ cancelled: true }> {
  const storage = getStorage();
  const file = await prisma().bookFile.findUnique({ where: { id: input.fileId } });
  if (!file) throw new BooksError(404, 'NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।');
  const meta = (file.manifestJson ?? {}) as { uploadId?: string };
  if (isMultipartCapable(storage) && meta.uploadId) {
    await storage.abortMultipartUpload({ key: file.originalKey, uploadId: meta.uploadId }).catch(() => undefined);
  }
  await prisma().bookFile.delete({ where: { id: input.fileId } });
  await logChange(file.bookId, input.actorId, 'UPLOAD_CANCELLED', { fileId: input.fileId });
  return { cancelled: true };
}

/** A4: abandoned uploads older than 24 hours are removed, with their storage parts. */
export async function cleanupStaleUploads(actorId: string): Promise<{ cleaned: number }> {
  const storage = getStorage();
  const stale = await prisma().bookFile.findMany({
    where: { status: 'UPLOADING', createdAt: { lt: new Date(Date.now() - UPLOAD_STALE_MS) } },
  });
  let cleaned = 0;
  for (const file of stale) {
    const meta = (file.manifestJson ?? {}) as { uploadId?: string };
    if (isMultipartCapable(storage) && meta.uploadId) {
      await storage.abortMultipartUpload({ key: file.originalKey, uploadId: meta.uploadId }).catch(() => undefined);
    }
    await prisma().bookFile.delete({ where: { id: file.id } }).catch(() => undefined);
    cleaned += 1;
  }
  await logChange(null, actorId, 'UPLOAD_CLEANUP', { cleaned });
  return { cleaned };
}
