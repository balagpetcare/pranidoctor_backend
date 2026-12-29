/**
 * Book preparation (A5): read the PDF, render staff previews, read the text with the font of every
 * run, propose the contents, write the issues, and cut the sample. Runs in the `books` queue, one book
 * at a time, and is safe to run twice: rows are replaced, not appended.
 */
import { createHash } from 'node:crypto';

import { PDFiumLibrary } from '@hyzyla/pdfium';
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream } from 'pdf-lib';
import sharp from 'sharp';

import { convertRuns, fromBengaliDigits, isBijoyFontName } from './books.bijoy.js';
import { readBookSettings } from './books.settings.js';
import { BooksError, prisma } from './books.shared.js';
import { getStorage } from '../media/storage/index.js';
import { isMultipartCapable } from '../media/storage/interfaces/multipart-storage.interface.js';

export const PAGE_PREFIX = (bookId: string, version: number) => `books-pages/${bookId}/v${version}`;
export const COVER_KEY = (bookId: string) => `books-public/covers/${bookId}.jpg`;

interface TextRun { text: string; fontName: string | null; x: number; y: number; size: number }
interface PageReading { pageNumber: number; width: number; height: number; runs: TextRun[]; text: string; source: 'UNICODE' | 'BIJOY' | 'NONE'; unknown: string[] }

export interface IssueDraft { code: string; severity: 'BLOCKER' | 'WARNING'; message: string }

export interface TocDraft {
  chapterLabel: string | null;
  title: string;
  printedPage: number | null;
  pdfPage: number | null;
  isSample: boolean;
  isEmergency: boolean;
  parentIndex: number | null;
}

export interface PrepareResult {
  pageCount: number;
  textPages: number;
  bijoyFonts: string[];
  tocRows: number;
  issues: IssueDraft[];
  samplePageFrom: number | null;
  samplePageTo: number | null;
  unknown: string[];
}

async function setProgress(fileId: string, progress: number, status?: 'PREPARING'): Promise<void> {
  await prisma().bookFile.update({ where: { id: fileId }, data: { progress, ...(status ? { status } : {}) } });
}

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const chunk of stream) parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(parts);
}

/** Fonts of every page, from the PDF's own resource dictionaries (pdf.js only reports generics). */
export async function readPageFonts(bytes: Buffer): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  const pages = doc.getPages();
  for (let i = 0; i < pages.length; i++) {
    const names: string[] = [];
    const fonts = pages[i]!.node.Resources()?.lookup(PDFName.of('Font'));
    if (fonts instanceof PDFDict) {
      for (const [, ref] of fonts.entries()) {
        const dict = doc.context.lookup(ref);
        if (!(dict instanceof PDFDict)) continue;
        const base = dict.lookup(PDFName.of('BaseFont'));
        const name = base ? String(base).replace(/^\//, '').replace(/#20/g, ' ') : '';
        if (name) names.push(name);
      }
    }
    out.set(i + 1, names);
  }
  return out;
}

/** Embedded files, JavaScript and launch actions cannot be part of a book. */
export async function findForbiddenPdfContent(bytes: Buffer): Promise<string[]> {
  const found: string[] = [];
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  const catalog = doc.catalog;
  if (catalog.lookup(PDFName.of('Names')) instanceof PDFDict) {
    const names = catalog.lookup(PDFName.of('Names')) as PDFDict;
    if (names.has(PDFName.of('EmbeddedFiles'))) found.push('embedded file');
    if (names.has(PDFName.of('JavaScript'))) found.push('JavaScript');
  }
  for (const key of ['OpenAction', 'AA']) {
    const v = catalog.lookup(PDFName.of(key));
    if (v && v.constructor?.name?.includes('Dict')) found.push(key);
  }
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const subtype = obj.dict.lookup(PDFName.of('Subtype'));
      if (subtype && String(subtype) === '/JavaScript') found.push('JavaScript stream');
    } else if (obj instanceof PDFDict) {
      const s = obj.lookup(PDFName.of('S'));
      if (s && String(s) === '/JavaScript') found.push('JavaScript action');
      const ef = obj.lookup(PDFName.of('EF'));
      if (ef instanceof PDFDict) found.push('embedded file');
    } else if (obj instanceof PDFArray) {
      void 0;
    }
  }
  return [...new Set(found)];
}

/**
 * Text read from a PDF can carry NUL (0x00) and other control characters. Postgres refuses a NUL in a text
 * column ("invalid byte sequence for encoding UTF8: 0x00"), which failed the whole preparation. Keeps tab,
 * line feed and carriage return; everything else in the C0 range, DEL and the zero-width no-break space are dropped.
 */
export type PageTextSidecar = { pages: Record<string, string> };

export const PAGE_TEXT_ATTACHMENT = 'pagetext.json';

/**
 * The handbook builds write the correct Unicode text of every page into the PDF as an attached file
 * (`pagetext.json`), because Chromium's own text layer for Bengali is broken. Returns undefined when there is none
 * or it is not the expected shape; the caller then reads the PDF's text layer as before.
 */
export async function readEmbeddedPageText(bytes: Buffer | Uint8Array): Promise<PageTextSidecar | undefined> {
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
    try {
      const doc = await task.promise;
      // pdf.js 6 returns a Map (id -> {filename}) and loads the bytes with getAttachmentContent(id);
      // older versions return an object whose entries already carry `content`.
      const listed = (await doc.getAttachments()) as unknown;
      const entries: Array<[string, { filename?: string; content?: Uint8Array }]> =
        listed instanceof Map ? [...listed.entries()] : listed ? Object.entries(listed as Record<string, { filename?: string; content?: Uint8Array }>) : [];
      const hit = entries.find(([, f]) => f.filename === PAGE_TEXT_ATTACHMENT);
      if (!hit) return undefined;
      const content = hit[1].content ?? ((await (doc as unknown as { getAttachmentContent(id: string): Promise<Uint8Array | null> }).getAttachmentContent(hit[0])) ?? undefined);
      if (!content) return undefined;
      const found = { content };
      const parsed = JSON.parse(Buffer.from(found.content).toString('utf8')) as { pages?: unknown };
      if (!parsed.pages || typeof parsed.pages !== 'object') return undefined;
      const pages: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed.pages as Record<string, unknown>)) {
        if (/^\d+$/.test(k) && typeof v === 'string') pages[k] = v;
      }
      return Object.keys(pages).length ? { pages } : undefined;
    } finally {
      await task.destroy().catch(() => undefined);
    }
  } catch {
    return undefined;
  }
}

export function stripControlChars(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFEFF]/g, '');
}

/** `অধ্যায়-3 : বিষয় 35` and its numbered sub-items (`৩৫`) at the end of the line. */
export function parseTocLine(line: string): { chapterLabel: string | null; title: string; printedPage: number | null; depth: 0 | 1 } | null {
  const cleaned = line.replace(/\u00a0/g, ' ').trim();
  if (!cleaned) return null;
  const withPage = /^(.*?)\s*([০-৯]{1,3}|\d{1,3})\s*$/u.exec(cleaned);
  if (!withPage) return null;
  const title = (withPage[1] ?? '').trim();
  const page = Number(fromBengaliDigits(withPage[2] ?? ''));
  if (!title || !Number.isFinite(page)) return null;
  const chapter = /^(অধ্যায়\s*[-–:]?\s*[০-৯0-9]+)\s*[-–:]?\s*(.*)$/u.exec(title);
  if (chapter) {
    return { chapterLabel: chapter[1]!.trim(), title: (chapter[2] ?? '').trim() || chapter[1]!.trim(), printedPage: page, depth: 0 };
  }
  if (/^[•·▪◦¤-]/.test(title)) return { chapterLabel: null, title: title.replace(/^[•·▪◦¤-]\s*/, ''), printedPage: page, depth: 1 };
  // A plain contents line (e.g. "Online Doctor Help Line 304") is still a page row; never guess a word.
  if (/[\u0980-\u09FF]|\p{L}{3}/u.test(title) && title.length >= 3) {
    return { chapterLabel: null, title, printedPage: page, depth: 1 };
  }
  return null;
}

async function readTextPages(
  bytes: Buffer,
  pageFonts: Map<number, string[]>,
  onPage: (reading: PageReading) => Promise<void>,
): Promise<{ pageCount: number; bijoyFonts: string[]; unknown: string[] }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    disableFontFace: true,
    // P16: `fontExtraProperties` is what makes `commonObjs.get(id).name` carry the real PDF font
    // name ("ABCDEE+SutonnyMJ"), not just the generic `sans-serif` family.
    fontExtraProperties: true,
  });
  const doc = await task.promise;
  const total = doc.numPages;
  const unknownAll = new Set<string>();
  const bijoyFonts = new Set<string>();
  for (let p = 1; p <= total; p++) {
    const page = await doc.getPage(p);
    const view = page.getViewport({ scale: 1 });
    const fonts = pageFonts.get(p) ?? [];
    // The operator list resolves the page's fonts into `commonObjs`; without it the per-run font
    // name is not available yet (pdf.js throws "object isn't resolved yet").
    await page.getOperatorList();
    const content = await page.getTextContent();
    // The font of each run as the PDF stores it (`page.commonObjs.get(id).name`), not the generic
    // `sans-serif` that `styles[fontName].fontFamily` gives. Falls back to the resource base name, then
    // the page's own font list, when pdf.js has not loaded the object.
    const realFont = (fontId: string): string | null => {
      try {
        const obj = page.commonObjs.get(fontId) as { name?: string } | undefined;
        if (obj?.name) return obj.name;
      } catch {
        // not yet resolved on this page
      }
      return (content.styles[fontId]?.fontFamily as string | undefined) ?? null;
    };
    const runs: TextRun[] = [];
    const lines: string[] = [];
    let lineRuns: { text: string; fontName: string | null }[] = [];
    const flushLine = () => {
      if (!lineRuns.length) return;
      const converted = convertRuns(lineRuns);
      for (const u of converted.unknown) unknownAll.add(u);
      const lineText = converted.text.trim();
      if (lineText) lines.push(lineText);
      lineRuns = [];
    };
    let pageHasBijoy = fonts.some((f) => isBijoyFontName(f));
    let lastY: number | null = null;
    for (const item of content.items) {
      if (!('str' in item) || typeof item.str !== 'string' || !item.str) continue;
      const fontName = realFont(item.fontName);
      if (isBijoyFontName(fontName)) {
        pageHasBijoy = true;
        bijoyFonts.add(fontName as string);
      }
      const tr = item.transform;
      const y = tr?.[5] ?? 0;
      const size = item.height ?? 0;
      // Some PDFs carry no EOL flags, so a line is also a change in the baseline y. Otherwise a whole
      // contents page arrives as one run and no chapter can be read from it.
      if (lastY !== null && Math.abs(y - lastY) > Math.max(1.5, size * 0.5)) flushLine();
      lastY = y;
      runs.push({ text: item.str, fontName, x: tr?.[4] ?? 0, y, size });
      lineRuns.push({ text: item.str, fontName });
      if (item.hasEOL) {
        flushLine();
        lastY = null;
      }
    }
    flushLine();
    const joined = stripControlChars(lines.join('\n'));
    const source: PageReading['source'] = joined.trim().length === 0 ? 'NONE' : pageHasBijoy ? 'BIJOY' : 'UNICODE';
    await onPage({
      pageNumber: p,
      width: Math.round(Number(view.width)),
      height: Math.round(Number(view.height)),
      runs,
      text: joined,
      source,
      unknown: [],
    });
    page.cleanup();
  }
  await task.destroy();
  return { pageCount: total, bijoyFonts: [...bijoyFonts], unknown: [...unknownAll] };
}

/** Only the sample pages, as their own small PDF, so a sample can never leak the book. */
export async function buildSamplePdf(bytes: Buffer, pages: number[]): Promise<Buffer> {
  const src = await PDFDocument.load(bytes, { updateMetadata: false });
  const out = await PDFDocument.create();
  const valid = pages.filter((p) => p >= 1 && p <= src.getPageCount());
  if (!valid.length) throw new BooksError(422, 'BOOK_SAMPLE_EMPTY', 'নমুনার জন্য কোনো পাতা নেই।');
  const copied = await out.copyPages(src, valid.map((p) => p - 1));
  for (const page of copied) out.addPage(page);
  out.setTitle('নমুনা');
  return Buffer.from(await out.save());
}

export async function prepareBookFile(
  fileId: string,
  options: { samplePages?: [number, number]; replaceToc?: boolean; keepCover?: boolean; pageText?: PageTextSidecar } = {},
): Promise<PrepareResult> {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) {
    throw new BooksError(
      503,
      'BOOK_STORAGE_NO_MULTIPART',
      'সংরক্ষণ ব্যবস্থা (S3/MinIO) চালু নেই; বড় বইয়ের ফাইল প্রস্তুত করা যাবে না।',
    );
  }
  const file = await prisma().bookFile.findUnique({ where: { id: fileId }, include: { book: true } });
  if (!file) throw new BooksError(404, 'BOOK_FILE_NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।');
  if (!file.originalKey) throw new BooksError(422, 'BOOK_FILE_NO_ORIGINAL', 'আপলোড শেষ হয়নি।');

  await prisma().bookFile.update({
    where: { id: fileId },
    data: { status: 'PREPARING', progress: 5, error: null },
  });

  try {
    const bytes = await readAll(await storage.getObjectStream(file.originalKey));
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BooksError(422, 'BOOK_NOT_PDF', 'ফাইলটি PDF নয়।');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await setProgress(fileId, 10);

    const forbidden = await findForbiddenPdfContent(bytes);
    const pageFonts = await readPageFonts(bytes);
    await setProgress(fileId, 15);

    // Text, page by page, with the font of every run.
    await prisma().bookPageText.deleteMany({ where: { fileId } });
    const readings: PageReading[] = [];
    const pageTextSidecar = options.pageText ?? (await readEmbeddedPageText(bytes));
    const sidecarPages = pageTextSidecar?.pages ?? {};
    const { pageCount, bijoyFonts, unknown } = await readTextPages(bytes, pageFonts, async (reading) => {
      readings.push({ ...reading, text: stripControlChars(sidecarPages[String(reading.pageNumber)] ?? reading.text).normalize('NFC') });
      const stored = readings[readings.length - 1]!;
      await prisma().bookPageText.create({
        data: { fileId, pdfPage: stored.pageNumber, text: stripControlChars(stored.text), source: sidecarPages[String(stored.pageNumber)] !== undefined ? 'UNICODE' : stored.source },
      });
    });
    await setProgress(fileId, 45);

    // Page pictures for staff, and a cover from page 1 when none was uploaded.
    const library = await PDFiumLibrary.init();
    const pdfiumDoc = await library.loadDocument(bytes);
    let n = 0;
    for (const page of pdfiumDoc.pages()) {
      n += 1;
      const rendered = await page.render({ scale: 1.4 });
      const image = await sharp(Buffer.from(rendered.data), {
        raw: { width: rendered.width, height: rendered.height, channels: 4 },
      })
        .jpeg({ quality: 78 })
        .toBuffer();
      await storage.putObjectStream({
        key: `${PAGE_PREFIX(file.bookId, file.version)}/${n}.jpg`,
        body: image,
        contentType: 'image/jpeg',
        contentLength: image.length,
        cacheControl: 'private, max-age=0',
      });
      if (n === 1 && !options.keepCover && !file.book.coverKey) {
        const cover = await sharp(image).resize({ width: 720, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
        await storage.putObjectStream({
          key: COVER_KEY(file.bookId),
          body: cover,
          contentType: 'image/jpeg',
          contentLength: cover.length,
          cacheControl: 'public, max-age=86400',
        });
        await prisma().book.update({
          where: { id: file.bookId },
          data: { coverKey: COVER_KEY(file.bookId), coverUrl: `/api/mobile/books/covers/${file.bookId}` },
        });
      }
      page.close();
      if (n % 10 === 0) await setProgress(fileId, Math.min(70, 45 + Math.round((n / Math.max(1, pageCount)) * 25)));
    }
    pdfiumDoc.destroy();
    library.destroy();
    await setProgress(fileId, 70);

    // Sample: the requested pages, else the first three pages of a file this short.
    const [from, to] = options.samplePages ?? [1, Math.min(3, pageCount)];

    // Contents proposal: PDF outline first, then the contents pages.
    const tocRows = options.replaceToc || (await prisma().bookTocEntry.count({ where: { fileId } })) === 0
      ? await proposeToc(bytes, readings, fileId)
      : await prisma().bookTocEntry.count({ where: { fileId } });
    // D3: the contents entries a guest may open are exactly the pages inside the sample window. Clear
    // any flag from an earlier range first, so a moved sample never leaves stale sample chapters.
    await prisma().bookTocEntry.updateMany({ where: { fileId }, data: { isSample: false } });
    await prisma().bookTocEntry.updateMany({
      where: { fileId, pdfPage: { gte: from, lte: to } },
      data: { isSample: true },
    });
    await setProgress(fileId, 80);

    const sampleBytes = await buildSamplePdf(bytes, Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i));
    const sampleKey = `books-private/${file.bookId}/v${file.version}/sample.pdf`;
    await storage.putObjectStream({
      key: sampleKey,
      body: sampleBytes,
      contentType: 'application/pdf',
      contentLength: sampleBytes.length,
      cacheControl: 'private, max-age=0',
    });

    // Issues.
    const issues = await collectIssues({ fileId, bookId: file.bookId, pageCount, readings, pdfPages: readings.length, forbidden, bijoyFonts });
    await prisma().bookIssue.deleteMany({ where: { fileId, acceptedAt: null } });
    if (issues.length) {
      await prisma().bookIssue.createMany({
        data: issues.map((i) => ({ bookId: file.bookId, fileId, code: i.code, severity: i.severity, message: i.message })),
      });
    }

    await prisma().bookFile.update({
      where: { id: fileId },
      data: {
        status: 'READY',
        progress: 100,
        pageCount,
        sha256,
        sampleKey,
        samplePageFrom: from,
        samplePageTo: to,
        textStatus: 'DRAFT',
        error: null,
      },
    });
    await prisma().book.update({
      where: { id: file.bookId },
      data: { pageCount, ...(file.book.currentFileId ? {} : { currentFileId: fileId }) },
    });
    await prisma().bookChangeLog.create({
      data: { bookId: file.bookId, action: 'PREPARED', detail: { fileId, version: file.version, pageCount, issues: issues.length } },
    });
    return { pageCount, textPages: readings.length, bijoyFonts, tocRows, issues, samplePageFrom: from, samplePageTo: to, unknown };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma().bookFile.update({ where: { id: fileId }, data: { status: 'FAILED', error: message.slice(0, 900) } }).catch(() => undefined);
    throw error;
  }
}

/** PDF outline, else the contents pages. The result is only a proposal for staff. */
async function proposeToc(bytes: Buffer, readings: PageReading[], fileId: string): Promise<number> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
  const doc = await task.promise;
  const outline = await doc.getOutline();
  const rows: TocDraft[] = [];
  if (outline?.length) {
    const walk = async (items: typeof outline, parentIndex: number | null) => {
      for (const item of items) {
        let pdfPage: number | null = null;
        try {
          const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
          if (Array.isArray(dest) && dest[0]) pdfPage = (await doc.getPageIndex(dest[0] as never)) + 1;
        } catch {
          pdfPage = null;
        }
        const index = rows.length;
        rows.push({ chapterLabel: null, title: item.title.trim(), printedPage: pdfPage, pdfPage, isSample: false, isEmergency: false, parentIndex });
        if (item.items?.length) await walk(item.items, index);
      }
    };
    await walk(outline, null);
  } else {
    // No outline: read the pages that start with "সূচি"/"বিষয়".
    const contentsPages = readings.filter((r) => /সূচি|বিষয়\s+পৃষ্ঠা/u.test(r.text.slice(0, 80)));
    let lastChapter = -1;
    for (const reading of contentsPages.length ? contentsPages : readings.slice(0, Math.min(6, readings.length))) {
      for (const line of reading.text.split('\n')) {
        const parsed = parseTocLine(line);
        if (!parsed) continue;
        if (parsed.depth === 0) {
          rows.push({ ...parsed, pdfPage: null, isSample: false, isEmergency: false, parentIndex: null });
          lastChapter = rows.length - 1;
        } else if (lastChapter >= 0) {
          rows.push({ ...parsed, pdfPage: null, isSample: false, isEmergency: false, parentIndex: lastChapter });
        }
      }
    }
  }
  await task.destroy();
  if (!rows.length) return 0;
  const ids: string[] = [];
  let order = 0;
  for (const row of rows) {
    const created = await prisma().bookTocEntry.create({
      data: {
        fileId,
        parentId: row.parentIndex !== null ? ids[row.parentIndex] ?? null : null,
        sortOrder: order++,
        chapterLabel: row.chapterLabel,
        title: stripControlChars(row.title).slice(0, 300),
        printedPage: row.printedPage,
        pdfPage: row.pdfPage,
        isSample: row.isSample,
        isEmergency: row.isEmergency,
      },
    });
    ids.push(created.id);
  }
  return rows.length;
}

async function collectIssues(input: {
  fileId: string;
  bookId: string;
  pageCount: number;
  readings: PageReading[];
  pdfPages: number;
  forbidden: string[];
  bijoyFonts: string[];
}): Promise<IssueDraft[]> {
  const issues: IssueDraft[] = [];
  const book = await prisma().book.findUnique({
    where: { id: input.bookId },
    select: { access: true, priceBdt: true, coverKey: true, _count: { select: { authors: true } } },
  });
  const rights = await prisma().bookRights.count({ where: { bookId: input.bookId, status: 'ACTIVE' } });
  const toc = await prisma().bookTocEntry.findMany({ where: { fileId: input.fileId }, orderBy: { sortOrder: 'asc' } });

  for (const f of input.forbidden) {
    issues.push({ code: 'PDF_FORBIDDEN_CONTENT', severity: 'BLOCKER', message: `PDF-এ ${f} পাওয়া গেছে; এটি সরাতে হবে।` });
  }
  const beyond = toc.filter((t) => t.printedPage !== null && t.printedPage > input.pageCount && t.pdfPage === null);
  if (beyond.length) {
    issues.push({
      code: 'TOC_BEYOND_PAGES',
      severity: 'BLOCKER',
      message: `সূচির ${beyond.length}টি লাইন ফাইলের ${input.pageCount} পাতার বাইরে যায় (সর্বোচ্চ পৃষ্ঠা ${Math.max(...beyond.map((b) => b.printedPage ?? 0))})।`,
    });
  }
  const emptyPages = input.readings.filter((r) => r.source === 'NONE').map((r) => r.pageNumber);
  if (emptyPages.length) {
    issues.push({
      code: 'PAGES_WITHOUT_TEXT',
      severity: 'WARNING',
      message: `${emptyPages.length}টি পাতায় পড়ার মতো লেখা পাওয়া যায়নি (পাতা ${emptyPages.slice(0, 12).join(', ')}${emptyPages.length > 12 ? '…' : ''})।`,
    });
  }
  if (input.bijoyFonts.length) {
    issues.push({ code: 'BIJOY_FONT', severity: 'WARNING', message: `বিজয় ফন্ট পাওয়া গেছে: ${input.bijoyFonts.join(', ')}। লেখা ইউনিকোডে রূপান্তর করা হয়েছে, যাচাই করুন।` });
  }
  // A chapter number twice, and a page number smaller than the one before.
  const chapters = toc.filter((t) => t.chapterLabel);
  const seen = new Map<string, number>();
  for (const c of chapters) {
    const key = (c.chapterLabel ?? '').replace(/\s+/g, '');
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const [label, count] of seen) {
    if (count > 1) issues.push({ code: 'CHAPTER_TWICE', severity: 'BLOCKER', message: `অধ্যায় নম্বরটি দুইবার আছে: ${label} (${count} বার)।` });
  }
  let previous = -1;
  for (const row of toc) {
    if (row.printedPage === null) continue;
    if (row.printedPage < previous) {
      issues.push({
        code: 'PAGE_ORDER',
        severity: 'BLOCKER',
        message: `পৃষ্ঠা নম্বর আগেরটির চেয়ে ছোট: "${row.title}" (${row.printedPage}) আগের ${previous}-এর পরে।`,
      });
      break;
    }
    previous = row.printedPage;
  }
  const noPdfPage = chapters.filter((c) => c.pdfPage === null);
  if (noPdfPage.length) {
    issues.push({ code: 'CHAPTER_WITHOUT_PDF_PAGE', severity: 'WARNING', message: `${noPdfPage.length}টি অধ্যায়ের PDF পাতা নির্ধারিত নয়; খোলা যাবে না।` });
  }
  if (!book?._count.authors) issues.push({ code: 'NO_AUTHOR', severity: 'BLOCKER', message: 'লেখকের নাম নেই।' });
  if (!rights) issues.push({ code: 'NO_RIGHTS', severity: 'BLOCKER', message: 'অনুমতির কাগজ যোগ করা হয়নি।' });
  if (book?.access === 'PAID' && book.priceBdt === null) {
    issues.push({ code: 'PAID_WITHOUT_PRICE', severity: 'WARNING', message: 'বইটি মূল্যবান কিন্তু দাম দেওয়া হয়নি।' });
  }
  if (!book?.coverKey) issues.push({ code: 'NO_COVER', severity: 'WARNING', message: 'প্রচ্ছদ নেই।' });
  return issues;
}

/** Staff action: read only the text again (B3), keeping the rendered pages and contents. */
export async function rereadText(fileId: string): Promise<{ textPages: number; unknown: string[] }> {
  const storage = getStorage();
  if (!isMultipartCapable(storage)) throw new BooksError(503, 'BOOK_STORAGE_NO_MULTIPART', 'সংরক্ষণ ব্যবস্থা চালু নেই।');
  const file = await prisma().bookFile.findUnique({ where: { id: fileId } });
  if (!file) throw new BooksError(404, 'BOOK_FILE_NOT_FOUND', 'ফাইলটি পাওয়া যায়নি।');
  const bytes = await readAll(await storage.getObjectStream(file.originalKey));
  const pageFonts = await readPageFonts(bytes);
  await prisma().bookPageText.deleteMany({ where: { fileId } });
  const { unknown } = await readTextPages(bytes, pageFonts, async (reading) => {
    await prisma().bookPageText.create({ data: { fileId, pdfPage: reading.pageNumber, text: stripControlChars(reading.text), source: reading.source } });
  });
  await prisma().bookFile.update({ where: { id: fileId }, data: { textStatus: 'DRAFT' } });
  return { textPages: await prisma().bookPageText.count({ where: { fileId } }), unknown };
}

export { readBookSettings };
