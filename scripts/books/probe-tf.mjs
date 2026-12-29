import fs from 'node:fs';
const {PDFDocument, PDFRawStream, PDFArray, decodePDFRawStream} = await import('pdf-lib');
const bytes = fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf');
const doc = await PDFDocument.load(bytes, {updateMetadata:false, throwOnInvalidObject:false});
for (const pn of [0,1,2]) {
  const page = doc.getPages()[pn];
  const arr = page.node.Contents() instanceof PDFArray ? page.node.Contents().asArray() : [page.node.Contents()];
  let raw='';
  for (const ref of arr){ const s = doc.context.lookup(ref); if (s instanceof PDFRawStream) raw += Buffer.from(decodePDFRawStream(s).decode()).toString('latin1')+'\n'; }
  const seq = [...raw.matchAll(/\/(F\d+)\s+[\d.]+\s+Tf/g)].map(m=>m[1]);
  console.log('page', pn+1, 'Tf sequence:', seq.join(','));
}
