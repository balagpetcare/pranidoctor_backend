/**
 * Content keys and the encrypted book package.
 *
 * Every book file has its own random 256-bit key. The key is stored wrapped (AES-256-GCM) with the
 * server key `BOOKS_MASTER_KEY`; the plain key never touches storage and is only returned by the
 * licence route. The package is AES-256-GCM in 1 MB chunks, a fresh nonce per chunk, and the file id,
 * version, kind, chunk number and chunk count as authenticated data, so a swapped or cut chunk fails.
 *
 * The format is written down in PACKAGE-FORMAT.md and pinned by fixed test vectors that the app tests
 * use too.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Transform, type TransformCallback } from 'node:stream';

import { BooksError } from './books.shared.js';
import type { BookKind } from './books.shared.js';

export const PACKAGE_MAGIC = Buffer.from('BGPK', 'ascii');
export const PACKAGE_TRAILER = Buffer.from('BGPM', 'ascii');
export const PACKAGE_VERSION = 1;
export const DEFAULT_CHUNK_SIZE = 1024 * 1024;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface PackageHeader {
  v: 1;
  fileId: string;
  fileVersion: number;
  kind: BookKind;
  chunkSize: number;
  createdAt: string;
}

export interface PackageManifest {
  format: 1;
  fileId: string;
  fileVersion: number;
  kind: BookKind;
  chunkSize: number;
  chunkCount: number;
  plainSize: number;
  plainSha256: string;
}

export interface SealedPackage { manifest: PackageManifest; sha256: string }

const MASTER_KEY_ENV = 'BOOKS_MASTER_KEY';
const KEY_MISSING_MESSAGE =
  'বইয়ের মাস্টার কী সেট করা নেই। সার্ভারের .env-এ BOOKS_MASTER_KEY যোগ করুন (৩২ বাইট, base64), তারপর সার্ভার চালু করুন।';

/** The server key that wraps every file key. Read on each call so a restart is not needed for a change. */
export function masterKey(): Buffer {
  const raw = process.env[MASTER_KEY_ENV]?.trim();
  if (!raw) throw new BooksError(503, 'BOOKS_KEY_MISSING', KEY_MISSING_MESSAGE);
  let key: Buffer;
  try {
    key = Buffer.from(raw, 'base64');
  } catch {
    throw new BooksError(503, 'BOOKS_KEY_INVALID', 'BOOKS_MASTER_KEY base64 নয়।');
  }
  if (key.length !== 32) throw new BooksError(503, 'BOOKS_KEY_INVALID', 'BOOKS_MASTER_KEY ৩২ বাইট হতে হবে।');
  return key;
}

export const hasMasterKey = (): boolean => {
  try {
    masterKey();
    return true;
  } catch {
    return false;
  }
};

export const generateContentKey = (): Buffer => randomBytes(32);

/** `v1.<iv>.<tag>.<ciphertext>`, all base64url. */
export function wrapContentKey(contentKey: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', masterKey(), iv);
  const ct = Buffer.concat([cipher.update(contentKey), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function unwrapContentKey(wrapped: string): Buffer {
  const [v, ivB64, tagB64, ctB64] = wrapped.split('.');
  if (v !== 'v1' || !ivB64 || !tagB64 || !ctB64) throw new BooksError(500, 'BOOKS_KEY_WRAP', 'সংরক্ষিত কী পড়া যায়নি।');
  const decipher = createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const key = Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64url')), decipher.final()]);
  if (key.length !== 32) throw new BooksError(500, 'BOOKS_KEY_WRAP', 'সংরক্ষিত কী সঠিক নয়।');
  return key;
}

export const chunkAad = (header: PackageHeader, index: number, chunkCount: number): Buffer =>
  Buffer.from(`${header.fileId}:${header.fileVersion}:${header.kind}:${index}:${chunkCount}`, 'utf8');

export function encryptChunk(key: Buffer, header: PackageHeader, index: number, chunkCount: number, plain: Buffer, nonce?: Buffer): Buffer {
  const iv = nonce ?? randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(chunkAad(header, index, chunkCount));
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, ct, cipher.getAuthTag()]);
}

export function decryptChunk(key: Buffer, header: PackageHeader, index: number, chunkCount: number, frame: Buffer): Buffer {
  if (frame.length < IV_BYTES + TAG_BYTES) throw new BooksError(422, 'BOOK_PACKAGE_CORRUPT', 'চাঙ্কটি অসম্পূর্ণ।');
  const iv = frame.subarray(0, IV_BYTES);
  const tag = frame.subarray(frame.length - TAG_BYTES);
  const ct = frame.subarray(IV_BYTES, frame.length - TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(chunkAad(header, index, chunkCount));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    // A changed byte, a moved chunk or another book's chunk all land here.
    throw new BooksError(422, 'BOOK_PACKAGE_CORRUPT', 'বইয়ের অংশটি যাচাই করা যায়নি।');
  }
}

function frameLen(size: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(size, 0);
  return b;
}

function headerBytes(header: PackageHeader): Buffer {
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  return Buffer.concat([PACKAGE_MAGIC, Buffer.from([PACKAGE_VERSION]), frameLen(json.length), json]);
}

/**
 * Encrypts a stream into a package. The caller pipes `stream` into storage; `done` resolves with the
 * manifest and package sha256 once the last byte has been read. No plain byte is written anywhere.
 */
export function sealPackage(
  meta: {
    fileId: string;
    fileVersion: number;
    kind: BookKind;
    /** Byte length of the plain file; the caller has it from `headObject`. Decides the chunk count. */
    plainSize: number;
    chunkSize?: number;
    contentKey?: Buffer;
    nonceFactory?: () => Buffer;
    now?: Date;
  },
): { stream: Transform; contentKey: Buffer; done: Promise<SealedPackage> } {
  const chunkSize = meta.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const chunkCount = Math.max(1, Math.ceil(meta.plainSize / chunkSize));
  const header: PackageHeader = {
    v: 1,
    fileId: meta.fileId,
    fileVersion: meta.fileVersion,
    kind: meta.kind,
    chunkSize,
    createdAt: (meta.now ?? new Date()).toISOString(),
  };
  const key = meta.contentKey ?? generateContentKey();
  const packageHash = createHash('sha256');
  const plainHash = createHash('sha256');
  let buffered: Buffer[] = [];
  let bufferedLen = 0;
  let index = 0;
  let seen = 0;
  let headerSent = false;

  const push = (out: Transform, buf: Buffer) => {
    packageHash.update(buf);
    out.push(buf);
  };
  const ensureHeader = (out: Transform) => {
    if (headerSent) return;
    push(out, headerBytes(header));
    headerSent = true;
  };

  const stream = new Transform({
    transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback) {
      buffered.push(chunk);
      bufferedLen += chunk.length;
      plainHash.update(chunk);
      seen += chunk.length;
      try {
        ensureHeader(this);
        while (bufferedLen >= chunkSize) {
          const all = Buffer.concat(buffered, bufferedLen);
          const plain = all.subarray(0, chunkSize);
          const rest = all.subarray(chunkSize);
          buffered = rest.length ? [rest] : [];
          bufferedLen = rest.length;
          if (index >= chunkCount) throw new BooksError(422, 'BOOK_PACKAGE_SIZE', 'ফাইলটি ঘোষিত আকারের চেয়ে বড়।');
          const frame = encryptChunk(key, header, index, chunkCount, plain, meta.nonceFactory?.());
          push(this, frameLen(frame.length));
          push(this, frame);
          index += 1;
        }
        cb();
      } catch (err) {
        cb(err as Error);
      }
    },
    flush(cb: TransformCallback) {
      try {
        ensureHeader(this);
        if (bufferedLen > 0 || index === 0) {
          if (index >= chunkCount && bufferedLen > 0) throw new BooksError(422, 'BOOK_PACKAGE_SIZE', 'ফাইলটি ঘোষিত আকারের চেয়ে বড়।');
          const plain = Buffer.concat(buffered, bufferedLen);
          const frame = encryptChunk(key, header, index, chunkCount, plain, meta.nonceFactory?.());
          push(this, frameLen(frame.length));
          push(this, frame);
          index += 1;
        }
        if (index !== chunkCount || seen !== meta.plainSize) {
          throw new BooksError(422, 'BOOK_PACKAGE_SIZE', 'ফাইলের আকার ঘোষণার সাথে মেলেনি।');
        }
        const manifest: PackageManifest = {
          format: 1,
          fileId: header.fileId,
          fileVersion: header.fileVersion,
          kind: header.kind,
          chunkSize,
          chunkCount,
          plainSize: seen,
          plainSha256: plainHash.digest('hex'),
        };
        const mjson = Buffer.from(JSON.stringify(manifest), 'utf8');
        push(this, mjson);
        push(this, frameLen(mjson.length));
        push(this, PACKAGE_TRAILER);
        doneResolve({ manifest, sha256: packageHash.digest('hex') });
        cb();
      } catch (err) {
        doneReject(err as Error);
        cb(err as Error);
      }
    },
  });

  let doneResolve!: (v: SealedPackage) => void;
  let doneReject!: (e: Error) => void;
  const done = new Promise<SealedPackage>((resolve, reject) => {
    doneResolve = resolve;
    doneReject = reject;
  });
  return { stream, contentKey: key, done };
}

/** The package header is written before the first frame; a caller that streams needs it up front. */
export function packageHeaderBytes(header: PackageHeader): Buffer {
  return headerBytes(header);
}

/** Reads a whole package held in memory. Used for the text package and by the tests. */
export function openPackage(key: Buffer, bytes: Buffer): { header: PackageHeader; manifest: PackageManifest; plain: Buffer } {
  if (bytes.length < 12) throw new BooksError(422, 'BOOK_PACKAGE_CORRUPT', 'প্যাকেজটি অসম্পূর্ণ।');
  if (!bytes.subarray(0, 4).equals(PACKAGE_MAGIC)) throw new BooksError(422, 'BOOK_PACKAGE_CORRUPT', 'এটি বইয়ের প্যাকেজ নয়।');
  const version = bytes[4];
  if (version !== PACKAGE_VERSION) throw new BooksError(422, 'BOOK_PACKAGE_VERSION', 'প্যাকেজের সংস্করণ অজানা।');
  const headerLen = bytes.readUInt32BE(5);
  const header = JSON.parse(bytes.subarray(9, 9 + headerLen).toString('utf8')) as PackageHeader;
  let offset = 9 + headerLen;
  const end = bytes.length - PACKAGE_TRAILER.length;
  if (!bytes.subarray(end).equals(PACKAGE_TRAILER)) throw new BooksError(422, 'BOOK_PACKAGE_CORRUPT', 'প্যাকেজের শেষ নেই।');
  const manifestLen = bytes.readUInt32BE(end - 4);
  const manifest = JSON.parse(bytes.subarray(end - 4 - manifestLen, end - 4).toString('utf8')) as PackageManifest;
  const framesEnd = end - 4 - manifestLen;
  const plain: Buffer[] = [];
  let index = 0;
  while (offset < framesEnd && index < manifest.chunkCount) {
    const len = bytes.readUInt32BE(offset);
    offset += 4;
    const frame = bytes.subarray(offset, offset + len);
    offset += len;
    plain.push(decryptChunk(key, header, index, manifest.chunkCount, frame));
    index += 1;
  }
  if (index !== manifest.chunkCount) throw new BooksError(422, 'BOOK_PACKAGE_CORRUPT', 'প্যাকেজের কিছু অংশ নেই।');
  const out = Buffer.concat(plain);
  if (createHash('sha256').update(out).digest('hex') !== manifest.plainSha256) {
    throw new BooksError(422, 'BOOK_PACKAGE_CORRUPT', 'বইয়ের বিষয়বস্তু মেলেনি।');
  }
  return { header, manifest, plain: out };
}

/** Where a package's frames start (the app's data source uses this with the manifest). */
export function packageFrameOffset(bytes: Buffer): number {
  const headerLen = bytes.readUInt32BE(5);
  return 9 + headerLen;
}
