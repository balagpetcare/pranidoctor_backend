import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const data = new Uint8Array(fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf'));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, disableFontFace: true }).promise;
console.log('pages', doc.numPages);
const outline = await doc.getOutline();
console.log('outline', outline ? outline.length : null);
for (let p = 1; p <= doc.numPages; p++) {
  const page = await doc.getPage(p);
  const tc = await page.getTextContent();
  const fonts = new Set();
  for (const it of tc.items) if (typeof it.str === 'string') fonts.add(tc.styles[it.fontName]?.fontFamily ?? '?');
  console.log('---- page', p, [...fonts].join(' | '));
  let line = '';
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    line += it.str;
    if (it.hasEOL) { if (line.trim()) console.log(JSON.stringify(line.trim())); line = ''; }
  }
  if (line.trim()) console.log(JSON.stringify(line.trim()));
}
