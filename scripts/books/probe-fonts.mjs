import fs from 'node:fs';
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const data = new Uint8Array(fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf'));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, disableFontFace: true }).promise;
const page = await doc.getPage(1);
const tc = await page.getTextContent();
console.log('styles', JSON.stringify(tc.styles).slice(0, 800));
console.log('item', JSON.stringify(tc.items[1]));
const ops = await page.getOperatorList();
const fontIds = new Set();
for (let i = 0; i < ops.fnArray.length; i++) if (ops.fnArray[i] === pdfjs.OPS.setFont) fontIds.add(ops.argsArray[i][0]);
for (const id of fontIds) {
  const f = page.commonObjs.get(id);
  console.log('font', id, f && { name: f.name, loadedName: f.loadedName, fallbackName: f.fallbackName, bold: f.bold });
}
