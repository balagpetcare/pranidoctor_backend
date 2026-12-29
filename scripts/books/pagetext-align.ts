/**
 * Page text for the handbooks, taken from the book's own source text instead of the PDF's text layer.
 *
 * Why: Chromium writes the Bengali PDFs without a Unicode map for many conjunct glyphs. Reading them back gives
 * NUL characters ("কর ন"), vowel signs before the consonant ("িকন ন") and lost letters, so in-book search and
 * the stored page text were wrong. The source HTML has the correct text but not the page of each paragraph.
 *
 * Method: both sides are reduced to a "skeleton" (base letters and digits only: no vowel signs, virama, nukta,
 * spaces or punctuation). The PDF page skeleton still holds most base letters. Paragraphs whose first letters
 * match a page strongly are anchors; the paragraphs between two anchors are spread over the pages in between by
 * letter count, then each is moved at most one page to the page that matches it best, never backwards.
 * On gabhi-palon (242 pages, 2,176 paragraphs): 1,220 anchors; 243 of 244 hidden anchors were put on the right page.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export type PageTextSidecar = { pages: Record<string, string> };
export type AlignStats = { pdfPages: number; blocks: number; anchors: number; pagesWithText: number };

const BLOCK_RE = /<(p|li|h1|h2|h3|td|th|caption|figcaption|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi;
const NESTED_RE = /<(p|li|h1|h2|h3|td|th|caption|figcaption|blockquote)\b/i;

const decode = (s: string): string =>
  s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

export function cleanText(html: string): string {
  return decode(html.replace(/<[^>]+>/g, ' '))
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Base letters and digits only; Bengali digits become ASCII, so "৩৫" equals "35". */
export function skeleton(text: string): string {
  const t = text
    .normalize('NFD')
    .replace(/\u09DC/g, '\u09A1')
    .replace(/\u09DD/g, '\u09A2')
    .replace(/\u09DF/g, '\u09AF');
  let out = '';
  for (const ch of t) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x9e6 && c <= 0x9ef) out += String(c - 0x9e6);
    else if ((c >= 0x985 && c <= 0x994) || (c >= 0x995 && c <= 0x9b9) || (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x7a)) out += ch;
    else if (c >= 0x41 && c <= 0x5a) out += ch.toLowerCase();
  }
  return out;
}

function grams(s: string, n = 3): Set<string> {
  const g = new Set<string>();
  for (let i = 0; i + n <= s.length; i += 1) g.add(s.slice(i, i + n));
  return g;
}

/**
 * For each block (in reading order) the 0-based index of the page it starts on.
 * `hide` is only for tests: block indexes whose anchor must be ignored.
 */
export function alignBlocks(blockSk: string[], pageSk: string[], hide: Set<number> = new Set()): { assign: number[]; anchors: number[] } {
  const N = pageSk.length;
  const pageGrams = pageSk.map((s) => grams(s));
  const keyOf = (i: number): string[] => [...grams(blockSk[i]!.slice(0, 40))];
  const scoreOn = (i: number, p: number): number => {
    const kg = keyOf(i);
    if (blockSk[i]!.length < 12 || !kg.length) return 0;
    let hit = 0;
    for (const g of kg) if (pageGrams[p]!.has(g)) hit += 1;
    return hit / kg.length;
  };

  const WINDOW = 25;
  let cursor = 0;
  const anchorPage = new Array<number>(blockSk.length).fill(-1);
  blockSk.forEach((sk, i) => {
    if (sk.length < 12) return;
    let best = -1;
    let bestScore = -1;
    for (let p = cursor; p < Math.min(N, cursor + WINDOW); p += 1) {
      const sc = scoreOn(i, p) - (p - cursor) * 0.002;
      if (sc > bestScore + 1e-9) { bestScore = sc; best = p; }
    }
    if (bestScore >= 0.5 && !hide.has(i)) { anchorPage[i] = best; cursor = best; }
  });

  const anchors: number[] = [];
  anchorPage.forEach((p, i) => { if (p >= 0) anchors.push(i); });
  const pageLen = pageSk.map((x) => x.length);
  const blockLen = blockSk.map((x) => x.length);

  const interpolate = (i0: number, p0: number, i1: number, p1: number, assign: number[]): void => {
    const idx: number[] = [];
    for (let i = i0 + 1; i < i1; i += 1) idx.push(i);
    if (!idx.length) return;
    const half0 = i0 >= 0 ? blockLen[i0]! / 2 : 0;
    const half1 = i1 < blockSk.length ? blockLen[i1]! / 2 : 0;
    const segBlocks = idx.reduce((n, i) => n + blockLen[i]!, 0) + half0 + half1 || 1;
    let pagesTotal = 0;
    for (let p = p0; p <= p1; p += 1) pagesTotal += pageLen[p]!;
    pagesTotal = pagesTotal || 1;
    let acc = half0;
    for (const i of idx) {
      const f = (acc + blockLen[i]! / 2) / segBlocks;
      acc += blockLen[i]!;
      let want = f * pagesTotal;
      let p = p0;
      while (p < p1 && want > pageLen[p]!) { want -= pageLen[p]!; p += 1; }
      assign[i] = p;
    }
  };

  const assign = new Array<number>(blockSk.length).fill(-1);
  anchors.forEach((i) => { assign[i] = anchorPage[i]!; });
  if (anchors.length) {
    const first = anchors[0]!;
    const last = anchors[anchors.length - 1]!;
    for (let k = 0; k + 1 < anchors.length; k += 1) interpolate(anchors[k]!, anchorPage[anchors[k]!]!, anchors[k + 1]!, anchorPage[anchors[k + 1]!]!, assign);
    interpolate(-1, 0, first, anchorPage[first]!, assign);
    interpolate(last, anchorPage[last]!, blockSk.length, N - 1, assign);
  } else {
    // no anchor at all: spread everything over the pages by letter count
    interpolate(-1, 0, blockSk.length, N - 1, assign);
  }

  const aset = new Set(anchors);
  let prev = 0;
  for (let i = 0; i < blockSk.length; i += 1) {
    if (aset.has(i)) { prev = assign[i]!; continue; }
    let nextAnchor = N - 1;
    for (let j = i + 1; j < blockSk.length; j += 1) if (aset.has(j)) { nextAnchor = assign[j]!; break; }
    const est = Math.max(0, assign[i]!);
    let best = Math.max(prev, Math.min(est, nextAnchor));
    let bs = -1;
    for (let p = Math.max(prev, est - 1); p <= Math.min(nextAnchor, est + 1); p += 1) {
      const sc = scoreOn(i, p) - Math.abs(p - est) * 0.03;
      if (sc > bs) { bs = sc; best = p; }
    }
    assign[i] = best;
    prev = best;
  }
  return { assign, anchors };
}

type BookConfig = { slug: string; front?: string[]; chapters?: string[] };

/** The paragraphs of the book in reading order: the config's front files, then its chapters. */
export async function readBlocks(dir: string): Promise<string[]> {
  const cfg = JSON.parse(await readFile(path.join(dir, 'book.config.json'), 'utf8')) as BookConfig;
  const blocks: string[] = [];
  for (const rel of [...(cfg.front ?? []), ...(cfg.chapters ?? [])]) {
    const html = (await readFile(path.join(dir, rel), 'utf8')).replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
    BLOCK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = BLOCK_RE.exec(html))) {
      if (NESTED_RE.test(m[2]!)) continue;
      const text = cleanText(m[2]!);
      if (text) blocks.push(text);
    }
  }
  return blocks;
}

async function pdfPageSkeletons(pdf: Uint8Array): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), useSystemFonts: false }).promise;
  const out: string[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const content = await (await doc.getPage(p)).getTextContent();
    out.push(skeleton(content.items.map((x) => ('str' in x ? x.str : '')).join(' ')));
  }
  return out;
}

export async function buildPageText(dir: string, pdf: Uint8Array): Promise<{ sidecar: PageTextSidecar; stats: AlignStats }> {
  const blocks = await readBlocks(dir);
  const pageSk = await pdfPageSkeletons(pdf);
  const { assign, anchors } = alignBlocks(blocks.map(skeleton), pageSk);
  const pages: Record<string, string> = {};
  blocks.forEach((text, i) => {
    const key = String(Math.max(0, assign[i]!) + 1);
    pages[key] = pages[key] ? `${pages[key]}\n${text}` : text;
  });
  return { sidecar: { pages }, stats: { pdfPages: pageSk.length, blocks: blocks.length, anchors: anchors.length, pagesWithText: Object.keys(pages).length } };
}
