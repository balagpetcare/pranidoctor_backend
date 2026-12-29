/**
 * Fixed test vectors for the package format (A7). The app tests decrypt the same bytes below, so any
 * change to the header, the framing or the authenticated data must change this file too.
 */
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  PACKAGE_MAGIC,
  PACKAGE_TRAILER,
  decryptChunk,
  encryptChunk,
  generateContentKey,
  openPackage,
  sealPackage,
  unwrapContentKey,
  wrapContentKey,
  type PackageHeader,
} from './books.crypto.js';

const KEY = Buffer.from('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff', 'hex');
const HEADER: PackageHeader = {
  v: 1,
  fileId: 'book_test_1',
  fileVersion: 1,
  kind: 'PDF',
  chunkSize: 8,
  createdAt: '2026-12-25T00:00:00.000Z',
};

const fixedNonce = (n: number): Buffer => Buffer.alloc(12, n);

describe('chunk encryption', () => {
  it('encrypts a known chunk to known bytes', () => {
    const plain = Buffer.from('abcdefgh', 'utf8');
    const frame = encryptChunk(KEY, HEADER, 0, 3, plain, fixedNonce(1));
    // nonce(12) + ciphertext(8) + tag(16), AES-256-GCM, AAD "book_test_1:1:PDF:0:3". The app tests
    // carry the same hex; changing it changes the format.
    expect(frame.toString('hex')).toBe('0101010101010101010101011155ddbc0bd313c2a227c441f2dca93074544fd754abe3f7');
  });

  it('decrypts what it encrypted', () => {
    const plain = Buffer.from('abcdefgh', 'utf8');
    const frame = encryptChunk(KEY, HEADER, 1, 3, plain, fixedNonce(2));
    expect(decryptChunk(KEY, HEADER, 1, 3, frame).toString('utf8')).toBe('abcdefgh');
  });

  it('refuses a moved chunk', () => {
    const frame = encryptChunk(KEY, HEADER, 0, 3, Buffer.from('abcdefgh'), fixedNonce(3));
    expect(() => decryptChunk(KEY, HEADER, 1, 3, frame)).toThrow(/যাচাই/);
  });

  it('refuses a chunk moved to another book or version', () => {
    const frame = encryptChunk(KEY, HEADER, 0, 3, Buffer.from('abcdefgh'), fixedNonce(4));
    expect(() => decryptChunk(KEY, { ...HEADER, fileId: 'book_test_2' }, 0, 3, frame)).toThrow(/যাচাই/);
    expect(() => decryptChunk(KEY, { ...HEADER, fileVersion: 2 }, 0, 3, frame)).toThrow(/যাচাই/);
  });

  it('refuses a changed byte and a cut frame', () => {
    const frame = encryptChunk(KEY, HEADER, 0, 3, Buffer.from('abcdefgh'), fixedNonce(5));
    const flipped = Buffer.from(frame);
    flipped[13] = flipped[13]! ^ 0xff;
    expect(() => decryptChunk(KEY, HEADER, 0, 3, flipped)).toThrow(/যাচাই/);
    expect(() => decryptChunk(KEY, HEADER, 0, 3, frame.subarray(0, frame.length - 1))).toThrow(/অসম্পূর্ণ|যাচাই/);
    expect(() => decryptChunk(KEY, HEADER, 0, 3, frame.subarray(0, 20))).toThrow(/অসম্পূর্ণ/);
  });
});

async function sealBytes(bytes: Buffer, chunkSize: number) {
  const sealed = sealPackage({
    fileId: HEADER.fileId,
    fileVersion: 1,
    kind: 'PDF',
    plainSize: bytes.length,
    chunkSize,
    contentKey: KEY,
    nonceFactory: () => fixedNonce(9),
    now: new Date(HEADER.createdAt),
  });
  const out: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    sealed.stream.on('data', (b: Buffer) => out.push(b));
    sealed.stream.on('end', () => resolve());
    sealed.stream.on('error', reject);
    Readable.from([bytes]).pipe(sealed.stream);
  });
  return { package: Buffer.concat(out), manifest: (await sealed.done).manifest, sha256: (await sealed.done).sha256 };
}

describe('package', () => {
  it('round-trips two chunks and a manifest', async () => {
    const bytes = Buffer.from('abcdefgh12345678', 'utf8'); // 2 chunks of 8
    const { package: pkg, manifest } = await sealBytes(bytes, 8);
    expect(pkg.subarray(0, 4).toString('ascii')).toBe(PACKAGE_MAGIC.toString('ascii'));
    expect(pkg.subarray(pkg.length - 4).toString('ascii')).toBe(PACKAGE_TRAILER.toString('ascii'));
    expect(manifest.chunkCount).toBe(2);
    expect(manifest.plainSize).toBe(16);
    expect(manifest.plainSha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    const opened = openPackage(KEY, pkg);
    expect(opened.plain.toString('utf8')).toBe('abcdefgh12345678');
    expect(opened.header).toEqual({ ...HEADER, createdAt: HEADER.createdAt });
  });

  it('refuses a truncated package and a swapped chunk', async () => {
    const bytes = Buffer.from('abcdefgh12345678', 'utf8');
    const { package: pkg } = await sealBytes(bytes, 8);
    expect(() => openPackage(KEY, pkg.subarray(0, pkg.length - 5))).toThrow(/অসম্পূর্ণ|যাচাই|শেষ নেই/);

    // Swap the two frames' payloads; the header and trailer stay valid.
    const headerLen = pkg.readUInt32BE(5) + 9;
    const firstLen = pkg.readUInt32BE(headerLen);
    const first = Buffer.from(pkg.subarray(headerLen + 4, headerLen + 4 + firstLen));
    const secondStart = headerLen + 4 + firstLen + 4;
    const secondLen = pkg.readUInt32BE(headerLen + 4 + firstLen);
    const swapped = Buffer.concat([
      pkg.subarray(0, headerLen + 4),
      pkg.subarray(secondStart, secondStart + secondLen),
      pkg.subarray(headerLen + 4 + firstLen, headerLen + 4 + firstLen + 4),
      first,
      pkg.subarray(secondStart + secondLen),
    ]);
    expect(() => openPackage(KEY, swapped)).toThrow(/যাচাই/);
  });
});

describe('content key wrapping', () => {
  it('wraps with BOOKS_MASTER_KEY and unwraps to the same key', () => {
    process.env['BOOKS_MASTER_KEY'] ??= Buffer.alloc(32, 7).toString('base64');
    const key = generateContentKey();
    const wrapped = wrapContentKey(key);
    expect(wrapped).not.toContain(key.toString('base64'));
    expect(unwrapContentKey(wrapped).equals(key)).toBe(true);
    expect(() => unwrapContentKey(wrapped.slice(0, -4) + 'AAAA')).toThrow();
  });
});
