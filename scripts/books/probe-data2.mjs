import fs from 'node:fs';
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const data = new Uint8Array(fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf'));
for (const opts of [{}, {disableFontFace:false}]) {
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, ...opts }).promise;
  const page = await doc.getPage(1);
  await page.getOperatorList();
  const tc = await page.getTextContent();
  const id = tc.items.find(i=>i.str)?.fontName;
  const f = page.commonObjs.get(id);
  console.log(JSON.stringify(opts), id, 'dataType=', typeof f.data, 'mimetype=', f.mimetype, 'bbox=', f.bbox);
  try { const d=f.data; console.log(' len', d && d.length); } catch(e){ console.log('err', e.message); }
  await doc.destroy();
}
