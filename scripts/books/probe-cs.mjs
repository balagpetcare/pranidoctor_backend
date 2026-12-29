import fs from 'node:fs';
const {PDFDocument, PDFName, PDFRawStream, PDFArray} = await import('pdf-lib');
const bytes = fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf');
const doc = await PDFDocument.load(bytes, {updateMetadata:false, throwOnInvalidObject:false});
const page = doc.getPages()[0];
let c = page.node.Contents(); 
const streams = c instanceof PDFArray ? [...c.asArray()].map(r=>doc.context.lookup(r)) : [c];
const raw = streams.map(s=> s instanceof PDFRawStream ? Buffer.from(s.contents).toString('latin1') : '').join('\n');
console.log(raw.slice(0, 2500));
