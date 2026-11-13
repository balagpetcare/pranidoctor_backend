/**
 * Magic-byte detection. The result — never the filename or browser MIME — decides what a file is.
 * Callers pass the first bytes of the object (64 KiB is plenty).
 */
export interface SniffResult {
  mime: string;
  /** Canonical extension (no dot) used to build the object key. */
  ext: string;
}

export type DangerousKind = 'executable' | 'script' | 'markup';

const ascii = (b: Buffer, start: number, end: number): string => b.toString('latin1', start, end);

const FTYP_IMAGE = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'heif']);
const FTYP_AUDIO = new Set(['M4A ', 'M4B ', 'M4P ']);

/** Executables, scripts and active markup — rejected outright regardless of declared type. */
export function detectDangerous(buf: Buffer): DangerousKind | null {
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) return 'executable'; // MZ
  if (buf.length >= 4 && buf[0] === 0x7f && ascii(buf, 1, 4) === 'ELF') return 'executable';
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0xcafebabe) return 'executable'; // Java class / fat Mach-O
  if (buf.length >= 4 && (buf.readUInt32LE(0) === 0xfeedface || buf.readUInt32LE(0) === 0xfeedfacf)) {
    return 'executable';
  }
  if (buf.length >= 2 && ascii(buf, 0, 2) === '#!') return 'script';
  const head = buf.toString('utf8', 0, Math.min(buf.length, 512)).replace(/^﻿/, '').trimStart().toLowerCase();
  if (head.startsWith('<?php') || head.startsWith('<%')) return 'script';
  if (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<svg') ||
    head.startsWith('<?xml') ||
    head.startsWith('<script') ||
    head.startsWith('<iframe')
  ) {
    return 'markup';
  }
  return null;
}

function sniffIsoBmff(buf: Buffer): SniffResult | null {
  if (buf.length < 12 || ascii(buf, 4, 8) !== 'ftyp') return null;
  const brand = ascii(buf, 8, 12);
  if (FTYP_IMAGE.has(brand)) return { mime: 'image/heic', ext: 'heic' };
  if (brand === 'avif' || brand === 'avis') return { mime: 'image/avif', ext: 'avif' };
  if (FTYP_AUDIO.has(brand)) return { mime: 'audio/mp4', ext: 'm4a' };
  if (brand === 'qt  ') return { mime: 'video/quicktime', ext: 'mov' };
  if (brand.startsWith('3gp') || brand.startsWith('3g2')) return { mime: 'video/3gpp', ext: '3gp' };
  return { mime: 'video/mp4', ext: 'mp4' };
}

function sniffZipOffice(buf: Buffer): SniffResult | null {
  if (!(buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)) {
    return null;
  }
  const text = buf.toString('latin1');
  if (!text.includes('[Content_Types].xml')) return { mime: 'application/zip', ext: 'zip' };
  if (text.includes('word/')) {
    return {
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ext: 'docx',
    };
  }
  if (text.includes('xl/')) {
    return {
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ext: 'xlsx',
    };
  }
  if (text.includes('ppt/')) {
    return {
      mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ext: 'pptx',
    };
  }
  return { mime: 'application/zip', ext: 'zip' };
}

export function sniffMedia(buf: Buffer): SniffResult | null {
  if (buf.length < 4) return null;

  // Images
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    ascii(buf, 1, 4) === 'PNG' &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (ascii(buf, 0, 4) === 'GIF8') return { mime: 'image/gif', ext: 'gif' };

  // RIFF containers
  if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF') {
    const form = ascii(buf, 8, 12);
    if (form === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
    if (form === 'WAVE') return { mime: 'audio/wav', ext: 'wav' };
    return null;
  }

  // Documents
  if (ascii(buf, 0, 5) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  if (
    buf.length >= 8 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0 &&
    buf[4] === 0xa1 &&
    buf[5] === 0xb1 &&
    buf[6] === 0x1a &&
    buf[7] === 0xe1
  ) {
    // Legacy .doc/.xls/.ppt share this container; the specific type comes from the declared MIME.
    return { mime: 'application/x-ole-storage', ext: 'bin' };
  }
  const zip = sniffZipOffice(buf);
  if (zip) return zip;

  // Video / audio containers
  const bmff = sniffIsoBmff(buf);
  if (bmff) return bmff;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    const head = buf.toString('latin1', 0, Math.min(buf.length, 64));
    if (head.includes('webm')) return { mime: 'video/webm', ext: 'webm' };
    return { mime: 'video/x-matroska', ext: 'mkv' };
  }
  if (ascii(buf, 0, 4) === 'OggS') return { mime: 'audio/ogg', ext: 'ogg' };
  if (ascii(buf, 0, 4) === 'fLaC') return { mime: 'audio/flac', ext: 'flac' };
  if (ascii(buf, 0, 3) === 'ID3') return { mime: 'audio/mpeg', ext: 'mp3' };
  if (buf[0] === 0xff && ((buf[1] ?? 0) & 0xe0) === 0xe0) {
    const b1 = buf[1] ?? 0;
    if ((b1 & 0xf6) === 0xf0) return { mime: 'audio/aac', ext: 'aac' }; // ADTS: layer bits 00
    if ((b1 & 0x06) !== 0) return { mime: 'audio/mpeg', ext: 'mp3' };
  }
  return null;
}
