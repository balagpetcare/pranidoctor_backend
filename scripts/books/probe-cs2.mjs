import fs from 'node:fs';
const {PDFDocument, PDFName, PDFRawStream, PDFArray, decodePDFRawStream} = await import('pdf-lib');
const bytes = fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf');
const doc = await PDFDocument.load(bytes, {updateMetadata:false, throwOnInvalidObject:false});
const page = doc.getPages()[0];
let c = page.node.Contents();
const arr = c instanceof PDFArray ? c.asArray() : [c];
let raw='';
for (const ref of arr){ const s = doc.context.lookup(ref); if (s instanceof PDFRawStream) raw += Buffer.from(decodePDFRawStream(s).decode()).toString('latin1') + '\n'; }
console.log(raw.slice(0,1800));
