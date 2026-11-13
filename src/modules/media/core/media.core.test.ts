import { describe, expect, it } from 'vitest';

import { MediaError } from './media.errors.js';
import { assertSafeObjectKey, originalKey, sanitizeDisplayName } from './media.keys.js';
import { expectedPartSize, planMultipart, validateCompletedParts } from './media.multipart.js';
import { loadMediaPolicy, needsMultipart, validateUpload } from './media.policy.js';
import { detectDangerous, sniffMedia } from './media.sniff.js';

const pad = (head: Buffer, n = 64): Buffer =>
  Buffer.concat([head, Buffer.alloc(Math.max(0, n - head.length))]);
const ftyp = (brand: string): Buffer =>
  pad(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftyp'), Buffer.from(brand)]));
const JPEG = pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
const PNG = pad(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const PDF = pad(Buffer.from('%PDF-1.7\n'));
const OLE = pad(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
const policy = loadMediaPolicy({});

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof MediaError ? e.code : `other:${String(e)}`;
  }
  return undefined;
};

describe('sniffMedia', () => {
  it('detects common formats from magic bytes', () => {
    expect(sniffMedia(JPEG)?.mime).toBe('image/jpeg');
    expect(sniffMedia(PNG)?.mime).toBe('image/png');
    expect(sniffMedia(PDF)?.mime).toBe('application/pdf');
    expect(
      sniffMedia(pad(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])))?.mime
    ).toBe('image/webp');
    expect(
      sniffMedia(pad(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')])))?.mime
    ).toBe('audio/wav');
    expect(sniffMedia(pad(Buffer.from('OggS')))?.mime).toBe('audio/ogg');
    expect(sniffMedia(pad(Buffer.from('ID3\x03')))?.mime).toBe('audio/mpeg');
    expect(sniffMedia(pad(Buffer.from([0xff, 0xfb, 0x90, 0x00])))?.mime).toBe('audio/mpeg');
    expect(sniffMedia(pad(Buffer.from([0xff, 0xf1, 0x50, 0x80])))?.mime).toBe('audio/aac');
  });

  it('tells ISO-BMFF brands apart (mp4 / mov / m4a / heic)', () => {
    expect(sniffMedia(ftyp('isom'))?.mime).toBe('video/mp4');
    expect(sniffMedia(ftyp('mp42'))?.mime).toBe('video/mp4');
    expect(sniffMedia(ftyp('qt  '))?.mime).toBe('video/quicktime');
    expect(sniffMedia(ftyp('M4A '))?.mime).toBe('audio/mp4');
    expect(sniffMedia(ftyp('heic'))?.mime).toBe('image/heic');
  });

  it('detects OOXML families and legacy OLE', () => {
    const zip = (inner: string): Buffer =>
      pad(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from(`[Content_Types].xml ${inner}`)]), 256);
    expect(sniffMedia(zip('word/document.xml'))?.ext).toBe('docx');
    expect(sniffMedia(zip('xl/workbook.xml'))?.ext).toBe('xlsx');
    expect(sniffMedia(zip('ppt/slides/slide1.xml'))?.ext).toBe('pptx');
    expect(sniffMedia(pad(Buffer.from([0x50, 0x4b, 3, 4, 1, 2, 3])))?.mime).toBe('application/zip');
    expect(sniffMedia(OLE)?.mime).toBe('application/x-ole-storage');
  });

  it('detects webm vs matroska', () => {
    const ebml = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
    expect(sniffMedia(pad(Buffer.concat([ebml, Buffer.from('....webm')])))?.mime).toBe('video/webm');
    expect(sniffMedia(pad(Buffer.concat([ebml, Buffer.from('....matroska')])))?.mime).toBe('video/x-matroska');
  });

  it('returns null for unknown content', () => {
    expect(sniffMedia(pad(Buffer.from('hello world, plain text')))).toBeNull();
  });
});

describe('detectDangerous', () => {
  it('flags executables, scripts and active markup', () => {
    expect(detectDangerous(pad(Buffer.from('MZ\x90\x00')))).toBe('executable');
    expect(detectDangerous(pad(Buffer.from('\x7fELF')))).toBe('executable');
    expect(detectDangerous(pad(Buffer.from('#!/bin/sh\n')))).toBe('script');
    expect(detectDangerous(pad(Buffer.from('<?php echo 1;')))).toBe('script');
    expect(detectDangerous(pad(Buffer.from('  <svg xmlns="http://www.w3.org/2000/svg"><script>')))).toBe('markup');
    expect(detectDangerous(pad(Buffer.from('<!DOCTYPE html><html>')))).toBe('markup');
  });

  it('does not flag real media', () => {
    expect(detectDangerous(JPEG)).toBeNull();
    expect(detectDangerous(PDF)).toBeNull();
    expect(detectDangerous(ftyp('isom'))).toBeNull();
  });
});

describe('validateUpload', () => {
  const ok = (over: Partial<Parameters<typeof validateUpload>[1]> = {}) =>
    validateUpload(policy, {
      fileName: 'a.jpg',
      sizeBytes: 1000,
      head: JPEG,
      declaredMime: 'image/jpeg',
      ...over,
    });

  it('accepts a matching image and derives ext from content, not the filename', () => {
    expect(ok({ fileName: 'weird.PNG.txt' })).toMatchObject({ kind: 'IMAGE', mime: 'image/jpeg', ext: 'jpg' });
  });

  it('accepts octet-stream / missing declared type when content is valid', () => {
    expect(ok({ declaredMime: 'application/octet-stream' }).mime).toBe('image/jpeg');
    expect(ok({ declaredMime: undefined }).mime).toBe('image/jpeg');
  });

  it('rejects a declared/content mismatch', () => {
    expect(code(() => ok({ declaredMime: 'application/pdf' }))).toBe('MEDIA_TYPE_MISMATCH');
  });

  it('rejects spoofed executables and dangerous names', () => {
    expect(code(() => ok({ head: pad(Buffer.from('MZ\x90\x00')), declaredMime: 'image/jpeg' }))).toBe(
      'MEDIA_DANGEROUS_CONTENT'
    );
    expect(code(() => ok({ fileName: 'invoice.pdf.exe' }))).toBe('MEDIA_DANGEROUS_CONTENT');
    expect(code(() => ok({ fileName: 'x.svg' }))).toBe('MEDIA_DANGEROUS_CONTENT');
  });

  it('rejects unrecognised, empty and disallowed types', () => {
    expect(code(() => ok({ head: pad(Buffer.from('plain text')), declaredMime: 'text/plain' }))).toBe(
      'MEDIA_UNRECOGNIZED'
    );
    expect(code(() => ok({ sizeBytes: 0 }))).toBe('MEDIA_EMPTY');
    expect(code(() => ok({ head: pad(Buffer.from('GIF89a')), declaredMime: 'image/gif' }))).toBe(
      'MEDIA_TYPE_NOT_ALLOWED'
    );
  });

  it('enforces per-kind size limits (video 500 MB default, image 5 MB)', () => {
    expect(code(() => ok({ sizeBytes: 6 * 1024 * 1024 }))).toBe('MEDIA_TOO_LARGE');
    const video = { fileName: 'v.mp4', head: ftyp('isom'), declaredMime: 'video/mp4' };
    expect(validateUpload(policy, { ...video, sizeBytes: 500 * 1024 * 1024 }).kind).toBe('VIDEO');
    expect(code(() => validateUpload(policy, { ...video, sizeBytes: 501 * 1024 * 1024 }))).toBe('MEDIA_TOO_LARGE');
  });

  it('accepts iOS .mov, audio m4a/mp3 and office docs; restricts by allowedKinds', () => {
    expect(
      validateUpload(policy, { fileName: 'c.mov', sizeBytes: 10, head: ftyp('qt  '), declaredMime: 'video/quicktime' }).kind
    ).toBe('VIDEO');
    expect(
      validateUpload(policy, { fileName: 'v.m4a', sizeBytes: 10, head: ftyp('M4A '), declaredMime: 'audio/x-m4a' }).kind
    ).toBe('AUDIO');
    expect(
      validateUpload(policy, { fileName: 'v.mp3', sizeBytes: 10, head: pad(Buffer.from('ID3\x03')), declaredMime: 'audio/mp3' }).mime
    ).toBe('audio/mpeg');
    const docx = pad(
      Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from('[Content_Types].xml word/document.xml')]),
      128
    );
    expect(
      validateUpload(policy, { fileName: 'r.docx', sizeBytes: 10, head: docx, declaredMime: 'application/octet-stream' }).kind
    ).toBe('DOCUMENT');
    expect(
      validateUpload(policy, { fileName: 'r.doc', sizeBytes: 10, head: OLE, declaredMime: 'application/msword' }).ext
    ).toBe('doc');
    expect(
      code(() => validateUpload(policy, { fileName: 'r.doc', sizeBytes: 10, head: OLE, declaredMime: 'image/jpeg' }))
    ).toBe('MEDIA_TYPE_NOT_ALLOWED');
    expect(code(() => ok({ allowedKinds: ['DOCUMENT'] }))).toBe('MEDIA_TYPE_NOT_ALLOWED');
  });

  it('honours env overrides', () => {
    const p = loadMediaPolicy({ UPLOAD_MAX_VIDEO_MB: '80', UPLOAD_ALLOWED_IMAGE_TYPES: 'image/png' });
    expect(p.limits.VIDEO).toBe(80 * 1024 * 1024);
    expect(p.allowed.has('image/jpeg')).toBe(false);
    expect(needsMultipart(p, 100 * 1024 * 1024)).toBe(true);
    expect(needsMultipart(p, 1024)).toBe(false);
  });
});

describe('object keys', () => {
  it('builds keys from verified ext only', () => {
    expect(originalKey('abc12345XYZ', 'mp4')).toBe('media/abc12345XYZ/original/source.mp4');
    expect(code(() => originalKey('abc12345XYZ', 'mp4/../x'))).toBe('MEDIA_UNSAFE_KEY');
    expect(code(() => originalKey('../etc', 'mp4'))).toBe('MEDIA_UNSAFE_KEY');
  });

  it('rejects traversal and odd characters', () => {
    for (const bad of ['../a', 'a/../b', '/abs', 'a//b', 'a\\b', 'a b', 'a\0b', '', 'a/./b']) {
      expect(code(() => assertSafeObjectKey(bad)), bad).toBe('MEDIA_UNSAFE_KEY');
    }
    expect(assertSafeObjectKey('media/id12345/hls/360p/seg_00001.ts')).toContain('seg_00001');
  });

  it('sanitises display names', () => {
    expect(sanitizeDisplayName('../../etc/pass\u0000wd')).toBe('passwd');
    expect(sanitizeDisplayName('   ')).toBe('file');
    expect(sanitizeDisplayName('.hidden<>.pdf')).toBe('hidden.pdf');
  });
});

describe('multipart planning', () => {
  const MB = 1024 * 1024;

  it('plans 16 MiB parts for a 500 MB file', () => {
    const p = planMultipart(500 * MB, 16 * MB);
    expect(p.partSizeBytes).toBe(16 * MB);
    expect(p.partCount).toBe(32);
    expect(expectedPartSize(p, 32)).toBe(500 * MB - 31 * 16 * MB);
    expect(expectedPartSize(p, 1)).toBe(16 * MB);
  });

  it('grows part size to stay within 10 000 parts and never goes below 5 MiB', () => {
    const big = planMultipart(200 * 1024 * MB, 5 * MB);
    expect(big.partCount).toBeLessThanOrEqual(10_000);
    expect(planMultipart(6 * MB, 1 * MB).partSizeBytes).toBe(5 * MB);
  });

  it('validates completed part lists', () => {
    const p = planMultipart(40 * MB, 16 * MB); // 3 parts: 16 + 16 + 8
    const a = { partNumber: 1, etag: '"a"', sizeBytes: 16 * MB };
    const b = { partNumber: 2, etag: '"b"', sizeBytes: 16 * MB };
    const c = { partNumber: 3, etag: '"c"', sizeBytes: 8 * MB };
    expect(validateCompletedParts(p, [b, a, c]).map((x) => x.etag)).toEqual(['a', 'b', 'c']);
    expect(code(() => validateCompletedParts(p, [a, b]))).toBe('MEDIA_INVALID_PARTS');
    expect(code(() => validateCompletedParts(p, [a, a, c]))).toBe('MEDIA_INVALID_PARTS');
    expect(code(() => validateCompletedParts(p, [{ ...a, etag: '' }, b, c]))).toBe('MEDIA_INVALID_PARTS');
    expect(code(() => validateCompletedParts(p, [a, b, { ...c, sizeBytes: 1 }]))).toBe('MEDIA_INVALID_PARTS');
  });
});
