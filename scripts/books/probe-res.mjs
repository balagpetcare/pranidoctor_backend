import fs from 'node:fs';
const {PDFDocument, PDFName, PDFDict} = await import('pdf-lib');
const bytes = fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf');
const doc = await PDFDocument.load(bytes, {updateMetadata:false, throwOnInvalidObject:false});
const pages = doc.getPages();
for (let i=0;i<Math.min(3,pages.length);i++){
  const fonts = pages[i].node.Resources()?.lookup(PDFName.of('Font'));
  const entries = fonts instanceof PDFDict ? [...fonts.entries()].map(([k,v])=>{ const d=doc.context.lookup(v); const base=d instanceof PDFDict? d.lookup(PDFName.of('BaseFont')):null; return String(k)+'='+String(base); }) : [];
  console.log('page',i+1, entries.join(' '));
}
const content = pages[0].node.Contents();
console.log('contents type', content && content.constructor.name);
