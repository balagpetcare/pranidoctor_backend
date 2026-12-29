import fs from 'node:fs';
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const data = new Uint8Array(fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf'));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, disableFontFace: true }).promise;
for (const n of [1,2,3]) {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  const ids = new Set(tc.items.filter(i=>i.str).map(i=>i.fontName));
  console.log('page', n, [...ids].join(','));
}
