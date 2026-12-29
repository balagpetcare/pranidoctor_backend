import fs from 'node:fs';
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const data = new Uint8Array(fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf'));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, disableFontFace: true, fontExtraProperties: true }).promise;
const page = await doc.getPage(3);
await page.getOperatorList();
const tc = await page.getTextContent();
const ids=[...new Set(tc.items.filter(i=>i.str).map(i=>i.fontName))];
for (const id of ids){
  const f = page.commonObjs.get(id);
  console.log(id, f.constructor.name, Object.getOwnPropertyNames(f).join(','), '| symbols', Object.getOwnPropertySymbols(f).map(String).join(','));
}
