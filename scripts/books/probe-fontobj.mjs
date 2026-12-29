import fs from 'node:fs';
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const data = new Uint8Array(fs.readFileSync('E:/PraniDoctor/design-handoff/boighor-2026-12-25/book/book_content.pdf'));
const doc = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, disableFontFace: true }).promise;
const page = await doc.getPage(1);
await page.getOperatorList();
const tc = await page.getTextContent();
const ids=[...new Set(tc.items.filter(i=>i.str).map(i=>i.fontName))];
for (const id of ids){
  const f = page.commonObjs.get(id);
  const proto = Object.getPrototypeOf(f);
  console.log(id, 'own:', JSON.stringify(Object.fromEntries(Object.entries(f).filter(([k,v])=>typeof v!=='function').map(([k,v])=>[k, typeof v==='object'? (v&&v.constructor&&v.constructor.name):v]))), 'protoKeys:', Object.getOwnPropertyNames(proto).slice(0,40).join(','));
}
